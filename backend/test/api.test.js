// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';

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
      return fetch(`${apiUrl}/api/tasks`, { method: 'POST', body: form });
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
});
