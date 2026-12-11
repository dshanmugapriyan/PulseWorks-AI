// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createSessionToken } from '../src/auth.js';
import { AttachmentChunk } from '../src/models/AttachmentChunk.js';
import { Task } from '../src/models/Task.js';
import { User } from '../src/models/User.js';

vi.stubEnv('JWT_SECRET', 'test-only-secret-that-is-at-least-32-bytes');
const { app } = await import('../src/app.js');

let server;
let apiUrl;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  apiUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('API middleware', () => {
  it('returns backend and database connection status at /', async () => {
    const response = await fetch(`${apiUrl}/`);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      service: 'PulseWorks AI API',
      status: 'running',
      database: expect.stringMatching(/^(connected|disconnected)$/),
    });
  });

  it('sets Helmet headers and allows the configured frontend origin', async () => {
    const response = await fetch(`${apiUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  it('rejects insecure production requests and serves HTTPS requests with HSTS', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const insecureResponse = await fetch(`${apiUrl}/api/auth/me`, {
        headers: { 'X-Forwarded-Proto': 'http' },
      });
      const secureResponse = await fetch(`${apiUrl}/api/auth/me`, {
        headers: { 'X-Forwarded-Proto': 'https' },
      });
      const healthResponse = await fetch(`${apiUrl}/api/health`, {
        headers: { 'X-Forwarded-Proto': 'http' },
      });

      expect(insecureResponse.status).toBe(426);
      await expect(insecureResponse.json()).resolves.toMatchObject({
        error: { code: 'HTTPS_REQUIRED' },
      });
      expect(secureResponse.status).toBe(401);
      expect(secureResponse.headers.get('strict-transport-security')).toBeTruthy();
      expect(healthResponse.status).toBe(200);
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it('rejects unapproved origins and invalid JSON with explicit errors', async () => {
    const corsResponse = await fetch(`${apiUrl}/api/health`, {
      headers: { Origin: 'https://not-allowed.example' },
    });
    const jsonResponse = await fetch(`${apiUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    });

    expect(corsResponse.status).toBe(403);
    expect(jsonResponse.status).toBe(400);
    await expect(jsonResponse.json()).resolves.toMatchObject({
      error: { code: 'INVALID_JSON' },
    });

  });

  it('rejects unsupported, invalid, and oversized task attachments', async () => {
    vi.spyOn(User, 'findById').mockResolvedValue({
      _id: '507f1f77bcf86cd799439011',
      name: 'API test member',
      email: 'member@example.com',
      role: 'member',
      isActive: true,
    });
    const cookie = `pulseworks_session=${createSessionToken('507f1f77bcf86cd799439011')}`;
    const task = {
      title: 'Attach task image',
      description: 'Store a visual reference alongside this task.',
      priority: 'medium',
      category: 'automation',
      agentPipeline: 'Orchestrator',
      maxTokens: 4096,
      dueDate: new Date().toISOString().slice(0, 10),
      tags: ['images'],
      requireHumanApproval: false,
    };
    const submit = async (file, filename) => {
      const form = new FormData();
      form.append('task', JSON.stringify(task));
      form.append('attachment', file, filename);
      return fetch(`${apiUrl}/api/tasks`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: form,
      });
    };

    const unsupported = await submit(new Blob(['not supported'], { type: 'application/zip' }), 'file.zip');
    const invalidContent = await submit(new Blob(['not an image'], { type: 'image/png' }), 'file.png');
    const oversized = await submit(
      new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: 'image/png' }),
      'large.png',
    );

    expect(unsupported.status).toBe(400);
    await expect(unsupported.json()).resolves.toMatchObject({
      error: { code: 'INVALID_ATTACHMENT_TYPE' },
    });
    expect(invalidContent.status).toBe(400);
    await expect(invalidContent.json()).resolves.toMatchObject({
      error: { code: 'INVALID_IMAGE_CONTENT' },
    });
    expect(oversized.status).toBe(413);
    await expect(oversized.json()).resolves.toMatchObject({
      error: { code: 'ATTACHMENT_TOO_LARGE' },
    });
  });

  it('registers members with an HttpOnly session cookie and never returns password hashes', async () => {
    const id = '507f1f77bcf86cd799439011';
    const createdUser = {
      _id: { toString: () => id },
      name: 'Taylor User',
      email: 'taylor@example.com',
      role: 'member',
      isActive: true,
    };
    const createSpy = vi.spyOn(User, 'create').mockResolvedValue(createdUser);
    const response = await fetch(`${apiUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Taylor User',
        email: 'TAYLOR@example.com',
        password: 'a long test password',
        role: 'admin',
      }),
    });
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data).toMatchObject({ id, role: 'member', email: 'taylor@example.com' });
    expect(body.data).not.toHaveProperty('passwordHash');
    expect(createSpy.mock.calls[0][0].passwordHash).toMatch(/^scrypt\$/);
    expect(createSpy.mock.calls[0][0].passwordHash).not.toContain('a long test password');
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(response.headers.get('set-cookie')).toMatch(/SameSite=Strict/i);
    expect(response.headers.get('set-cookie')).toContain('pulseworks_session=');
  });

  it('authenticates with the stored password hash and rejects incorrect passwords', async () => {
    const { hashPassword } = await import('../src/auth.js');
    const user = {
      _id: { toString: () => '507f1f77bcf86cd799439011' },
      name: 'Taylor User',
      email: 'taylor@example.com',
      role: 'member',
      isActive: true,
      passwordHash: await hashPassword('a long test password'),
    };
    vi.spyOn(User, 'findOne').mockImplementation(() => ({
      select: async () => user,
    }));

    const login = async (password) =>
      fetch(`${apiUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, password }),
      });

    const validResponse = await login('a long test password');
    expect(validResponse.status).toBe(200);
    expect(validResponse.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    const invalidResponse = await login('incorrect password');
    expect(invalidResponse.status).toBe(401);
    await expect(invalidResponse.json()).resolves.toMatchObject({
      error: { code: 'INVALID_CREDENTIALS' },
    });
  });

  it('returns the current user without private fields and clears the session on logout', async () => {
    const userId = '507f1f77bcf86cd799439014';
    const user = {
      _id: { toString: () => userId },
      name: 'Taylor User',
      email: 'taylor@example.com',
      role: 'member',
      isActive: true,
      passwordHash: 'private-hash',
    };
    vi.spyOn(User, 'findById').mockResolvedValue(user);
    const cookie = `pulseworks_session=${createSessionToken(userId)}`;

    const me = await fetch(`${apiUrl}/api/auth/me`, { headers: { Cookie: cookie } });
    expect(me.status).toBe(200);
    await expect(me.json()).resolves.toEqual({
      data: { id: userId, name: user.name, email: user.email, role: user.role, isActive: true },
    });

    const logout = await fetch(`${apiUrl}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
    expect(logout.status).toBe(204);
    expect(logout.headers.get('set-cookie')).toMatch(/pulseworks_session=;/);
    expect(logout.headers.get('set-cookie')).toMatch(/Expires=Thu, 01 Jan 1970/i);
  });

  it('requires authentication for tasks and limits user management to administrators', async () => {
    const unauthenticated = await fetch(`${apiUrl}/api/tasks`);
    expect(unauthenticated.status).toBe(401);
    const unauthenticatedSummary = await fetch(`${apiUrl}/api/ai/summarize-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Summarize task', description: 'A task description to summarize.' }),
    });
    expect(unauthenticatedSummary.status).toBe(401);
    const unauthenticatedAttachmentQuestion = await fetch(`${apiUrl}/api/ai/ask-attachment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: '507f1f77bcf86cd799439011', question: 'What is in this document?' }),
    });
    expect(unauthenticatedAttachmentQuestion.status).toBe(401);

    const findUserSpy = vi.spyOn(User, 'findById');
    findUserSpy
      .mockResolvedValueOnce({
        _id: '507f1f77bcf86cd799439011',
        role: 'member',
        isActive: true,
      })
      .mockResolvedValueOnce({
        _id: '507f1f77bcf86cd799439011',
        role: 'admin',
        isActive: true,
      });

    const cookie = `pulseworks_session=${createSessionToken('507f1f77bcf86cd799439011')}`;
    const memberResponse = await fetch(`${apiUrl}/api/users`, { headers: { Cookie: cookie } });
    expect(memberResponse.status).toBe(403);
    await expect(memberResponse.json()).resolves.toMatchObject({
      error: { code: 'FORBIDDEN' },
    });

    vi.spyOn(User, 'find').mockImplementation(() => ({
      sort() {
        return this;
      },
      limit() {
        return this;
      },
      lean: async () => [],
    }));
    const adminResponse = await fetch(`${apiUrl}/api/users`, { headers: { Cookie: cookie } });
    expect(adminResponse.status).toBe(200);
    await expect(adminResponse.json()).resolves.toEqual({ data: [] });
  });

  it('answers attachment questions using MongoDB vector search sources', async () => {
    const userId = '507f1f77bcf86cd799439019';
    const taskId = '507f1f77bcf86cd799439020';
    const cookie = `pulseworks_session=${createSessionToken(userId)}`;
    const apiFetch = globalThis.fetch;
    const providerFetch = vi.fn(async (url) => new Response(
      JSON.stringify(url.endsWith('/embeddings')
        ? { data: [{ embedding: Array(1536).fill(0.1) }] }
        : { choices: [{ message: { content: 'The policy requires approval. [Source 1]' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubEnv('OPENAI_API_KEY', 'test-openai-key');
    vi.stubGlobal('fetch', async (url, options) => {
      if (url === 'https://api.openai.com/v1/embeddings' || url === 'https://api.openai.com/v1/chat/completions') {
        return providerFetch(url, options);
      }
      return apiFetch(url, options);
    });
    vi.spyOn(User, 'findById').mockResolvedValue({
      _id: userId,
      role: 'member',
      isActive: true,
    });
    vi.spyOn(Task, 'findById').mockReturnValue({
      lean: async () => ({ _id: taskId, attachmentKind: 'document' }),
    });
    const vectorSearch = vi.spyOn(AttachmentChunk, 'aggregate').mockResolvedValue([
      { chunkIndex: 2, content: 'Critical changes require human approval.' },
    ]);

    const response = await apiFetch(`${apiUrl}/api/ai/ask-attachment`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, question: 'What requires approval?' }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: {
        answer: 'The policy requires approval. [Source 1]',
        sources: [{ id: 1, chunk: 3, excerpt: 'Critical changes require human approval.' }],
      },
    });
    expect(vectorSearch).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({
        $vectorSearch: expect.objectContaining({ path: 'embedding', queryVector: Array(1536).fill(0.1) }),
      }),
    ]));
    expect(providerFetch).toHaveBeenCalledTimes(2);
  });

  it('rejects attachment questions on tasks without a document attachment and supports Pinecone', async () => {
    const userId = '507f1f77bcf86cd799439019';
    const taskId = '507f1f77bcf86cd799439021';
    const cookie = `pulseworks_session=${createSessionToken(userId)}`;
    const apiFetch = globalThis.fetch;

    vi.spyOn(User, 'findById').mockResolvedValue({
      _id: userId,
      role: 'member',
      isActive: true,
    });
    vi.spyOn(Task, 'findById')
      .mockReturnValueOnce({
        lean: async () => ({ _id: taskId, attachmentKind: 'image' }),
      })
      .mockReturnValueOnce({
        lean: async () => ({ _id: taskId, attachmentKind: 'document' }),
      });

    const imageTaskResponse = await apiFetch(`${apiUrl}/api/ai/ask-attachment`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, question: 'What is inside this attachment?' }),
    });
    expect(imageTaskResponse.status).toBe(400);
    await expect(imageTaskResponse.json()).resolves.toMatchObject({
      error: { code: 'DOCUMENT_ATTACHMENT_REQUIRED' },
    });

    const previousEnv = {
      VECTOR_DB_PROVIDER: process.env.VECTOR_DB_PROVIDER,
      PINECONE_API_KEY: process.env.PINECONE_API_KEY,
      PINECONE_INDEX_HOST: process.env.PINECONE_INDEX_HOST,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    };
    process.env.VECTOR_DB_PROVIDER = 'pinecone';
    process.env.PINECONE_API_KEY = 'pcsk_test_key';
    process.env.PINECONE_INDEX_HOST = 'https://pulseworks-test.svc.aped-1234.pinecone.io';
    process.env.OPENAI_API_KEY = 'test-openai-key';

    try {
      vi.stubGlobal('fetch', async (url, options) => {
        if (url === 'https://api.openai.com/v1/embeddings') {
          return new Response(JSON.stringify({ data: [{ embedding: Array(1536).fill(0.2) }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://pulseworks-test.svc.aped-1234.pinecone.io/query') {
          return new Response(
            JSON.stringify({
              matches: [
                {
                  id: `${taskId}:1`,
                  score: 0.91,
                  metadata: { taskId, chunkIndex: 1, content: 'SLA uptime target is 99.9%.' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://api.openai.com/v1/chat/completions') {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'The SLA target is 99.9%. [Source 1]' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return apiFetch(url, options);
      });

      const pineconeResponse = await apiFetch(`${apiUrl}/api/ai/ask-attachment`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, question: 'What is the SLA uptime target?' }),
      });
      expect(pineconeResponse.status).toBe(200);
      await expect(pineconeResponse.json()).resolves.toEqual({
        data: {
          answer: 'The SLA target is 99.9%. [Source 1]',
          sources: [{ id: 1, chunk: 2, excerpt: 'SLA uptime target is 99.9%.' }],
        },
      });
    } finally {
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('proxies task summaries and enforces a per-user request limit', async () => {
    const userId = '507f1f77bcf86cd799439013';
    const cookie = `pulseworks_session=${createSessionToken(userId)}`;
    const apiFetch = globalThis.fetch;
    const providerFetch = vi.fn(async () => new Response(
      JSON.stringify({ choices: [{ message: { content: 'A concise task summary.' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubEnv('OPENAI_API_KEY', 'test-openai-key');
    vi.stubGlobal('fetch', async (url, options) => {
      if (url === 'https://api.openai.com/v1/chat/completions') return providerFetch(url, options);
      return apiFetch(url, options);
    });
    vi.spyOn(User, 'findById').mockResolvedValue({
      _id: userId,
      role: 'member',
      isActive: true,
    });

    const summarize = (title, description) =>
      apiFetch(`${apiUrl}/api/ai/summarize-task`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, description }),
      });

    const invalid = await summarize('', 'A task description to summarize.');
    expect(invalid.status).toBe(400);

    const first = await summarize('Summarize telemetry', 'Analyze hourly inference latency.');
    expect(first.status).toBe(200);
    await expect(first.json()).resolves.toEqual({ data: { summary: 'A concise task summary.' } });
    expect(first.headers.get('ratelimit-limit')).toBe('10');
    expect(first.headers.get('ratelimit-remaining')).toBe('9');

    let response;
    for (let request = 1; request < 10; request += 1) {
      response = await summarize('Summarize telemetry', 'Analyze hourly inference latency.');
      expect(response.status).toBe(200);
    }
    response = await summarize('Summarize telemetry', 'Analyze hourly inference latency.');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBeTruthy();
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'AI_RATE_LIMITED' },
    });
    expect(providerFetch).toHaveBeenCalledTimes(10);
    const [, options] = providerFetch.mock.calls[0];
    expect(options.headers.Authorization).toBe('Bearer test-openai-key');
    expect(JSON.parse(options.body).model).toBe('gpt-4o-mini');
  });

  it('proxies task summaries to OpenRouter when its key is configured', async () => {
    const userId = '507f1f77bcf86cd799439017';
    const cookie = `pulseworks_session=${createSessionToken(userId)}`;
    const apiFetch = globalThis.fetch;
    const providerFetch = vi.fn(async () => new Response(
      JSON.stringify({ choices: [{ message: { content: 'A concise task summary.' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key');
    vi.stubEnv('OPENROUTER_MODEL', 'openai/gpt-4o-mini');
    vi.stubGlobal('fetch', async (url, options) => {
      if (url === 'https://openrouter.ai/api/v1/chat/completions') return providerFetch(url, options);
      return apiFetch(url, options);
    });
    vi.spyOn(User, 'findById').mockResolvedValue({
      _id: userId,
      role: 'member',
      isActive: true,
    });

    const response = await apiFetch(`${apiUrl}/api/ai/summarize-task`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Summarize telemetry',
        description: 'Analyze hourly inference latency.',
      }),
    });

    expect(response.status).toBe(200);
    expect(providerFetch).toHaveBeenCalledOnce();
    const [, options] = providerFetch.mock.calls[0];
    expect(options.headers.Authorization).toBe('Bearer test-openrouter-key');
    expect(JSON.parse(options.body).model).toBe('openai/gpt-4o-mini');
  });

  it('creates, lists, reads, updates, and deletes tasks through authenticated routes', async () => {
    const userId = '507f1f77bcf86cd799439011';
    const taskId = '507f1f77bcf86cd799439015';
    const actor = {
      _id: { toString: () => userId },
      name: 'API test member',
      role: 'member',
      isActive: true,
    };
    const cookie = `pulseworks_session=${createSessionToken(userId)}`;
    vi.spyOn(User, 'findById').mockResolvedValue(actor);

    const now = new Date();
    const task = {
      _id: { toString: () => taskId },
      title: 'Build task API',
      description: 'Implement secure task endpoints for the workspace.',
      priority: 'medium',
      status: 'queued',
      category: 'automation',
      agentPipeline: 'Orchestrator',
      maxTokens: 4096,
      dueDate: new Date().toISOString().slice(0, 10),
      tags: ['api'],
      requireHumanApproval: false,
      progress: 0,
      createdAt: now,
      updatedAt: now,
    };
    const listQuery = {
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([task]),
    };
    vi.spyOn(Task, 'find').mockReturnValue(listQuery);
    vi.spyOn(Task, 'create').mockResolvedValue(task);
    const mutableTask = {
      ...task,
      toObject: () => ({ ...task }),
      save: vi.fn(async () => {}),
    };
    vi.spyOn(Task, 'findById')
      .mockResolvedValueOnce(task)
      .mockResolvedValueOnce(mutableTask);
    vi.spyOn(Task, 'findByIdAndDelete').mockResolvedValue(task);
    vi.spyOn(AttachmentChunk, 'deleteMany').mockResolvedValue({ deletedCount: 0 });

    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    const createResponse = await fetch(`${apiUrl}/api/tasks`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: task.title,
        description: task.description,
        priority: task.priority,
        category: task.category,
        agentPipeline: task.agentPipeline,
        maxTokens: task.maxTokens,
        dueDate: task.dueDate,
        tags: task.tags,
        requireHumanApproval: task.requireHumanApproval,
      }),
    });
    expect(createResponse.status).toBe(201);
    await expect(createResponse.json()).resolves.toMatchObject({ data: { id: taskId, title: task.title } });

    const listResponse = await fetch(`${apiUrl}/api/tasks?status=queued`, { headers: { Cookie: cookie } });
    expect(listResponse.status).toBe(200);
    await expect(listResponse.json()).resolves.toMatchObject({ data: [{ id: taskId, title: task.title }] });
    expect(Task.find).toHaveBeenCalledWith({ status: 'queued' });
    expect(listQuery.limit).toHaveBeenCalledWith(100);

    const readResponse = await fetch(`${apiUrl}/api/tasks/${taskId}`, { headers: { Cookie: cookie } });
    expect(readResponse.status).toBe(200);
    await expect(readResponse.json()).resolves.toMatchObject({ data: { id: taskId } });

    const updateResponse = await fetch(`${apiUrl}/api/tasks/${taskId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'completed', progress: 100 }),
    });
    expect(updateResponse.status).toBe(200);
    await expect(updateResponse.json()).resolves.toMatchObject({
      data: { id: taskId, status: 'completed', progress: 100 },
    });
    expect(mutableTask.save).toHaveBeenCalledOnce();

    const deleteResponse = await fetch(`${apiUrl}/api/tasks/${taskId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    expect(deleteResponse.status).toBe(204);
    expect(Task.findByIdAndDelete).toHaveBeenCalledWith(taskId);
  });

  it('supports administrator user CRUD without exposing password hashes', async () => {
    const adminId = '507f1f77bcf86cd799439011';
    const userId = '507f1f77bcf86cd799439016';
    const admin = {
      _id: { toString: () => adminId, equals: (id) => id === adminId },
      name: 'API test admin',
      role: 'admin',
      isActive: true,
    };
    const user = {
      _id: { toString: () => userId },
      name: 'New Member',
      email: 'new.member@example.com',
      role: 'member',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const cookie = `pulseworks_session=${createSessionToken(adminId)}`;
    vi.spyOn(User, 'findById').mockImplementation(async (id) => (id === adminId ? admin : user));
    const listQuery = {
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([user]),
    };
    vi.spyOn(User, 'find').mockReturnValue(listQuery);
    const createSpy = vi.spyOn(User, 'create').mockResolvedValue(user);
    vi.spyOn(User, 'findByIdAndUpdate').mockResolvedValue({ ...user, name: 'Updated Member' });
    vi.spyOn(User, 'findByIdAndDelete').mockResolvedValue(user);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    const listResponse = await fetch(`${apiUrl}/api/users`, { headers: { Cookie: cookie } });
    expect(listResponse.status).toBe(200);
    await expect(listResponse.json()).resolves.toMatchObject({ data: [{ id: userId, email: user.email }] });

    const createResponse = await fetch(`${apiUrl}/api/users`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: user.name,
        email: user.email,
        password: 'a long test password',
        role: 'member',
      }),
    });
    expect(createResponse.status).toBe(201);
    await expect(createResponse.json()).resolves.toMatchObject({
      data: { id: userId, role: 'member', email: user.email },
    });
    expect(createSpy.mock.calls[0][0].passwordHash).toMatch(/^scrypt\$/);
    expect(createSpy.mock.calls[0][0].passwordHash).not.toContain('a long test password');

    const readResponse = await fetch(`${apiUrl}/api/users/${userId}`, { headers: { Cookie: cookie } });
    expect(readResponse.status).toBe(200);
    const readBody = await readResponse.json();
    expect(readBody.data).toMatchObject({ id: userId, email: user.email });
    expect(readBody.data).not.toHaveProperty('passwordHash');

    const updateResponse = await fetch(`${apiUrl}/api/users/${userId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: 'Updated Member' }),
    });
    expect(updateResponse.status).toBe(200);
    await expect(updateResponse.json()).resolves.toMatchObject({ data: { name: 'Updated Member' } });
    expect(User.findByIdAndUpdate).toHaveBeenCalledWith(
      userId,
      { name: 'Updated Member' },
      { new: true, runValidators: true, context: 'query' },
    );

    const deleteResponse = await fetch(`${apiUrl}/api/users/${userId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    expect(deleteResponse.status).toBe(204);
    expect(User.findByIdAndDelete).toHaveBeenCalledWith(userId);
  });
});
