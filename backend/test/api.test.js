// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createSessionToken } from '../src/auth.js';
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
  it('sets Helmet headers and allows the configured frontend origin', async () => {
    const response = await fetch(`${apiUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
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

  it('rejects unsupported, invalid, and oversized task image attachments', async () => {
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

    const unsupported = await submit(new Blob(['not an image'], { type: 'application/pdf' }), 'file.pdf');
    const invalidContent = await submit(new Blob(['not an image'], { type: 'image/png' }), 'file.png');
    const oversized = await submit(
      new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: 'image/png' }),
      'large.png',
    );

    expect(unsupported.status).toBe(400);
    await expect(unsupported.json()).resolves.toMatchObject({
      error: { code: 'INVALID_IMAGE_TYPE' },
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

  it('requires authentication for tasks and limits user management to administrators', async () => {
    const unauthenticated = await fetch(`${apiUrl}/api/tasks`);
    expect(unauthenticated.status).toBe(401);
    const unauthenticatedSummary = await fetch(`${apiUrl}/api/ai/summarize-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Summarize task', description: 'A task description to summarize.' }),
    });
    expect(unauthenticatedSummary.status).toBe(401);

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
});
