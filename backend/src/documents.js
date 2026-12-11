import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';
import { AttachmentChunk } from './models/AttachmentChunk.js';

const OPENAI_EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings';
const OPENROUTER_EMBEDDINGS_URL = 'https://openrouter.ai/api/v1/embeddings';
const DEFAULT_OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';
const DEFAULT_OPENROUTER_EMBEDDING_MODEL = 'openai/text-embedding-3-small';
const DEFAULT_EMBEDDING_DIMENSIONS = 1536;
const EMBEDDING_BATCH_SIZE = 64;
const PINECONE_API_VERSION = '2025-10';
const PINECONE_UPSERT_BATCH_SIZE = 100;
const CHUNK_SIZE = 1200;
const CHUNK_OVERLAP = 200;
const TOP_K_CHUNKS = 5;

function createCodedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function getEmbeddingDimensions() {
  const configured = Number(process.env.EMBEDDING_DIMENSIONS);
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_EMBEDDING_DIMENSIONS;
}

function getEmbeddingProviderConfig() {
  if (process.env.OPENAI_API_KEY) {
    return {
      url: OPENAI_EMBEDDINGS_URL,
      apiKey: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_EMBEDDING_MODEL || DEFAULT_OPENAI_EMBEDDING_MODEL,
    };
  }
  if (process.env.OPENROUTER_API_KEY) {
    return {
      url: OPENROUTER_EMBEDDINGS_URL,
      apiKey: process.env.OPENROUTER_API_KEY,
      model: process.env.OPENROUTER_EMBEDDING_MODEL || DEFAULT_OPENROUTER_EMBEDDING_MODEL,
    };
  }
  throw createCodedError(
    'OPENAI_API_KEY or OPENROUTER_API_KEY is required to index attachment documents.',
    'DOCUMENT_AI_NOT_CONFIGURED',
  );
}

export function getVectorStoreProvider() {
  const explicit = process.env.VECTOR_DB_PROVIDER?.trim().toLowerCase();
  if (explicit === 'pinecone') {
    if (!process.env.PINECONE_API_KEY || !process.env.PINECONE_INDEX_HOST) {
      throw createCodedError(
        'PINECONE_API_KEY and PINECONE_INDEX_HOST are required when VECTOR_DB_PROVIDER is set to pinecone.',
        'DOCUMENT_VECTOR_SEARCH_UNAVAILABLE',
      );
    }
    return 'pinecone';
  }
  if (explicit === 'mongodb') {
    return 'mongodb';
  }
  if (explicit) {
    throw createCodedError(
      `Unsupported VECTOR_DB_PROVIDER "${explicit}". Use "mongodb" or "pinecone".`,
      'DOCUMENT_VECTOR_SEARCH_UNAVAILABLE',
    );
  }
  if (process.env.PINECONE_API_KEY && process.env.PINECONE_INDEX_HOST) {
    return 'pinecone';
  }
  return 'mongodb';
}

function getPineconeConfig() {
  const apiKey = process.env.PINECONE_API_KEY;
  const rawHost = process.env.PINECONE_INDEX_HOST?.trim();
  if (!apiKey || !rawHost) {
    throw createCodedError(
      'PINECONE_API_KEY and PINECONE_INDEX_HOST are required for Pinecone vector storage.',
      'DOCUMENT_VECTOR_SEARCH_UNAVAILABLE',
    );
  }

  let parsedHost;
  try {
    parsedHost = new URL(rawHost.startsWith('http://') || rawHost.startsWith('https://') ? rawHost : `https://${rawHost}`);
  } catch {
    throw createCodedError('PINECONE_INDEX_HOST must be a valid HTTPS host.', 'DOCUMENT_VECTOR_SEARCH_UNAVAILABLE');
  }

  if (parsedHost.protocol !== 'https:') {
    throw createCodedError('PINECONE_INDEX_HOST must use HTTPS.', 'DOCUMENT_VECTOR_SEARCH_UNAVAILABLE');
  }

  return {
    apiKey,
    baseUrl: parsedHost.origin,
    namespace: process.env.PINECONE_NAMESPACE || 'attachments',
  };
}

async function pineconeRequest(path, { method = 'POST', body } = {}) {
  const { apiKey, baseUrl } = getPineconeConfig();
  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Api-Key': apiKey,
        'Content-Type': 'application/json',
        'X-Pinecone-Api-Version': PINECONE_API_VERSION,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw createCodedError(
      'The Pinecone vector database is temporarily unreachable.',
      'DOCUMENT_VECTOR_SEARCH_UNAVAILABLE',
    );
  }

  if (!response.ok) {
    const error = createCodedError(
      `Pinecone vector operation failed (HTTP ${response.status}).`,
      'DOCUMENT_VECTOR_SEARCH_UNAVAILABLE',
    );
    error.httpStatus = response.status;
    throw error;
  }

  const text = await response.text();
  return text ? JSON.parse(text) : {};
}

export function chunkDocumentText(text) {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  const chunks = [];
  let start = 0;

  while (start < normalized.length) {
    let end = Math.min(start + CHUNK_SIZE, normalized.length);
    if (end < normalized.length) {
      const boundary = normalized.lastIndexOf('\n', end);
      const space = normalized.lastIndexOf(' ', end);
      const breakAt = Math.max(boundary, space);
      if (breakAt > start + CHUNK_SIZE / 2) end = breakAt;
    }

    const content = normalized.slice(start, end).trim();
    if (content) chunks.push(content);
    if (end === normalized.length) break;
    start = Math.max(start + 1, end - CHUNK_OVERLAP);
  }

  return chunks;
}

export async function extractDocumentText(buffer, mimeType) {
  try {
    if (mimeType === 'application/pdf') {
      const parsed = await pdfParse(buffer);
      return parsed.text;
    }

    if (mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      const parsed = await mammoth.extractRawText({ buffer });
      return parsed.value;
    }

    if (mimeType === 'text/plain') {
      return buffer.toString('utf8');
    }
  } catch {
    throw createCodedError(
      'The document could not be read. Verify that it is a valid PDF, DOCX, or TXT file.',
      'INVALID_DOCUMENT_CONTENT',
    );
  }

  throw createCodedError('Only PDF, DOCX, and TXT documents can be indexed.', 'UNSUPPORTED_DOCUMENT_TYPE');
}

export async function createEmbeddings(texts) {
  if (!Array.isArray(texts) || texts.length === 0) {
    return [];
  }

  const { url, apiKey, model } = getEmbeddingProviderConfig();
  const dimensions = getEmbeddingDimensions();
  const allEmbeddings = [];

  for (let offset = 0; offset < texts.length; offset += EMBEDDING_BATCH_SIZE) {
    const batch = texts.slice(offset, offset + EMBEDDING_BATCH_SIZE);
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model, input: batch }),
      });
    } catch {
      throw createCodedError(
        'The document embedding service could not be reached.',
        'DOCUMENT_EMBEDDING_FAILED',
      );
    }

    if (!response.ok) {
      throw createCodedError(
        'The document embedding service could not complete the request.',
        'DOCUMENT_EMBEDDING_FAILED',
      );
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw createCodedError(
        'The document embedding service returned an invalid response.',
        'DOCUMENT_EMBEDDING_FAILED',
      );
    }

    const sortedData = Array.isArray(result.data)
      ? [...result.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      : null;
    const embeddings = sortedData?.map((item) => item.embedding);

    if (
      !Array.isArray(embeddings) ||
      embeddings.length !== batch.length ||
      embeddings.some((embedding) =>
        !Array.isArray(embedding) ||
        embedding.length !== dimensions ||
        embedding.some((value) => !Number.isFinite(value)),
      )
    ) {
      throw createCodedError(
        'The document embedding service returned an invalid response.',
        'DOCUMENT_EMBEDDING_FAILED',
      );
    }

    allEmbeddings.push(...embeddings);
  }

  return allEmbeddings;
}

export async function prepareAttachmentDocument(buffer, mimeType) {
  const extractedText = await extractDocumentText(buffer, mimeType);
  if (!extractedText.trim()) {
    throw createCodedError('The attachment contains no readable text.', 'EMPTY_DOCUMENT');
  }

  const chunks = chunkDocumentText(extractedText);
  if (chunks.length === 0) {
    throw createCodedError('The attachment contains no readable text.', 'EMPTY_DOCUMENT');
  }

  return { chunks };
}

export async function indexPreparedAttachmentChunks(taskId, chunks, embeddings) {
  const provider = getVectorStoreProvider();

  if (provider === 'pinecone') {
    const { namespace } = getPineconeConfig();
    const taskIdStr = String(taskId);
    const vectors = chunks.map((content, chunkIndex) => ({
      id: `${taskIdStr}:${chunkIndex}`,
      values: embeddings[chunkIndex],
      metadata: {
        taskId: taskIdStr,
        chunkIndex,
        content,
      },
    }));

    for (let offset = 0; offset < vectors.length; offset += PINECONE_UPSERT_BATCH_SIZE) {
      await pineconeRequest('/vectors/upsert', {
        method: 'POST',
        body: {
          namespace,
          vectors: vectors.slice(offset, offset + PINECONE_UPSERT_BATCH_SIZE),
        },
      });
    }
    return;
  }

  await AttachmentChunk.insertMany(
    chunks.map((content, chunkIndex) => ({
      taskId,
      chunkIndex,
      content,
      embedding: embeddings[chunkIndex],
    })),
  );
}

export async function indexAttachmentDocument(taskId, buffer, mimeType) {
  const { chunks } = await prepareAttachmentDocument(buffer, mimeType);
  const embeddings = await createEmbeddings(chunks);
  await indexPreparedAttachmentChunks(taskId, chunks, embeddings);
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    return -1;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : -1;
}

function isUnsupportedVectorSearchStageError(error) {
  return (
    error?.code === 40324 ||
    /Unrecognized pipeline stage name.*\$vectorSearch/i.test(error?.message || '')
  );
}

export async function findRelevantAttachmentChunks(taskId, embedding) {
  const provider = getVectorStoreProvider();

  if (provider === 'pinecone') {
    const { namespace } = getPineconeConfig();
    const result = await pineconeRequest('/query', {
      method: 'POST',
      body: {
        namespace,
        vector: embedding,
        topK: TOP_K_CHUNKS,
        filter: { taskId: { $eq: String(taskId) } },
        includeMetadata: true,
      },
    });

    const matches = Array.isArray(result.matches) ? result.matches : [];
    return matches
      .filter(
        (match) =>
          typeof match?.metadata?.content === 'string' &&
          typeof match?.metadata?.chunkIndex === 'number',
      )
      .map((match) => ({
        content: match.metadata.content,
        chunkIndex: match.metadata.chunkIndex,
        score: match.score,
      }));
  }

  try {
    return await AttachmentChunk.aggregate([
      {
        $vectorSearch: {
          index: process.env.MONGODB_VECTOR_INDEX || 'attachment_vector_index',
          path: 'embedding',
          queryVector: embedding,
          numCandidates: 50,
          limit: TOP_K_CHUNKS,
          filter: { taskId },
        },
      },
      {
        $project: {
          content: 1,
          chunkIndex: 1,
          score: { $meta: 'vectorSearchScore' },
        },
      },
    ]);
  } catch (error) {
    if (!isUnsupportedVectorSearchStageError(error)) {
      throw error;
    }

    // Fallback for local MongoDB Community instances without Atlas $vectorSearch.
    const storedChunks = await AttachmentChunk.find({ taskId })
      .select('content chunkIndex embedding')
      .lean();
    return storedChunks
      .map((chunk) => ({
        content: chunk.content,
        chunkIndex: chunk.chunkIndex,
        score: cosineSimilarity(embedding, chunk.embedding),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, TOP_K_CHUNKS);
  }
}

export async function deleteAttachmentChunks(taskId) {
  const provider = getVectorStoreProvider();

  if (provider === 'pinecone') {
    const { namespace } = getPineconeConfig();
    const prefix = `${String(taskId)}:`;
    let paginationToken;
    const idsToDelete = [];

    try {
      do {
        const query = new URLSearchParams({
          namespace,
          prefix,
          limit: '100',
        });
        if (paginationToken) query.set('paginationToken', paginationToken);

        const listed = await pineconeRequest(`/vectors/list?${query.toString()}`, {
          method: 'GET',
        });
        const vectors = Array.isArray(listed.vectors) ? listed.vectors : [];
        for (const vector of vectors) {
          if (typeof vector?.id === 'string') idsToDelete.push(vector.id);
        }
        paginationToken = listed.pagination?.next;
      } while (paginationToken);

      for (let offset = 0; offset < idsToDelete.length; offset += 1000) {
        await pineconeRequest('/vectors/delete', {
          method: 'POST',
          body: {
            namespace,
            ids: idsToDelete.slice(offset, offset + 1000),
          },
        });
      }
      return;
    } catch (error) {
      if (error.httpStatus !== 400 && error.httpStatus !== 404) {
        throw error;
      }
      // Pod-based Pinecone indexes do not support /vectors/list; delete by metadata filter instead.
      await pineconeRequest('/vectors/delete', {
        method: 'POST',
        body: {
          namespace,
          filter: { taskId: { $eq: String(taskId) } },
        },
      });
      return;
    }
  }

  await AttachmentChunk.deleteMany({ taskId });
}
