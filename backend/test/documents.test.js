// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttachmentChunk } from '../src/models/AttachmentChunk.js';
import {
  chunkDocumentText,
  createEmbeddings,
  deleteAttachmentChunks,
  extractDocumentText,
  findRelevantAttachmentChunks,
  getVectorStoreProvider,
  indexAttachmentDocument,
} from '../src/documents.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('document indexing and vector search', () => {
  it('chunks long text with overlap and extracts plain text documents', async () => {
    const longText = Array.from({ length: 120 }, (_, i) => `Sentence number ${i} about policy rules.`).join(' ');
    const chunks = chunkDocumentText(longText);

    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => chunk.length <= 1200)).toBe(true);

    const extracted = await extractDocumentText(Buffer.from('Policy section A\nDetails here.', 'utf8'), 'text/plain');
    expect(extracted).toBe('Policy section A\nDetails here.');
  });

  it('creates embeddings via OpenRouter when only OPENROUTER_API_KEY is set', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key');
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ index: 0, embedding: Array(1536).fill(0.25) }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const embeddings = await createEmbeddings(['Hello world']);

    expect(embeddings).toHaveLength(1);
    expect(embeddings[0]).toHaveLength(1536);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/embeddings',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer test-openrouter-key' }),
      }),
    );
  });

  it('falls back to cosine similarity when local MongoDB does not support $vectorSearch', async () => {
    vi.stubEnv('VECTOR_DB_PROVIDER', 'mongodb');
    const unsupportedError = new Error("Unrecognized pipeline stage name: '$vectorSearch'");
    unsupportedError.code = 40324;
    vi.spyOn(AttachmentChunk, 'aggregate').mockRejectedValue(unsupportedError);
    vi.spyOn(AttachmentChunk, 'find').mockReturnValue({
      select: () => ({
        lean: async () => [
          { chunkIndex: 0, content: 'Unrelated section', embedding: [0, 1, 0] },
          { chunkIndex: 1, content: 'Matching policy section', embedding: [1, 0, 0] },
        ],
      }),
    });

    const matches = await findRelevantAttachmentChunks('507f1f77bcf86cd799439020', [1, 0, 0]);

    expect(matches[0]).toMatchObject({
      chunkIndex: 1,
      content: 'Matching policy section',
    });
    expect(matches[0].score).toBeCloseTo(1);
  });

  it('indexes, queries, and deletes attachment vectors in Pinecone when configured', async () => {
    vi.stubEnv('VECTOR_DB_PROVIDER', 'pinecone');
    vi.stubEnv('PINECONE_API_KEY', 'pcsk_test_key');
    vi.stubEnv('PINECONE_INDEX_HOST', 'https://pulseworks-test.svc.aped-1234.pinecone.io');
    vi.stubEnv('PINECONE_NAMESPACE', 'docs');
    vi.stubEnv('OPENAI_API_KEY', 'test-openai-key');

    const calls = [];
    vi.stubGlobal('fetch', async (url, options = {}) => {
      calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });

      if (url === 'https://api.openai.com/v1/embeddings') {
        return new Response(JSON.stringify({ data: [{ index: 0, embedding: Array(1536).fill(0.5) }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/vectors/upsert')) {
        return new Response(JSON.stringify({ upsertedCount: 1 }), { status: 200 });
      }
      if (url.endsWith('/query')) {
        return new Response(
          JSON.stringify({
            matches: [
              {
                id: 'task123:0',
                score: 0.94,
                metadata: { taskId: 'task123', chunkIndex: 0, content: 'Pinecone grounded excerpt.' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/vectors/list')) {
        return new Response(JSON.stringify({ vectors: [{ id: 'task123:0' }] }), { status: 200 });
      }
      if (url.endsWith('/vectors/delete')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    expect(getVectorStoreProvider()).toBe('pinecone');

    await indexAttachmentDocument('task123', Buffer.from('Pinecone grounded excerpt.', 'utf8'), 'text/plain');
    const matches = await findRelevantAttachmentChunks('task123', Array(1536).fill(0.5));
    await deleteAttachmentChunks('task123');

    expect(matches).toEqual([
      { content: 'Pinecone grounded excerpt.', chunkIndex: 0, score: 0.94 },
    ]);
    expect(calls.find((c) => c.url.endsWith('/vectors/upsert'))?.body).toMatchObject({
      namespace: 'docs',
      vectors: [
        {
          id: 'task123:0',
          metadata: { taskId: 'task123', chunkIndex: 0, content: 'Pinecone grounded excerpt.' },
        },
      ],
    });
    expect(calls.find((c) => c.url.endsWith('/vectors/delete'))?.body).toEqual({
      namespace: 'docs',
      ids: ['task123:0'],
    });
  });
});
