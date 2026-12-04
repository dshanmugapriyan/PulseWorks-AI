// @vitest-environment node
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { io as createClient } from 'socket.io-client';
import { createSessionToken } from '../src/auth.js';
import { User } from '../src/models/User.js';
import { app } from '../src/app.js';
import { initializeRealtime } from '../src/realtime.js';

vi.stubEnv('JWT_SECRET', 'test-only-secret-that-is-at-least-32-bytes');

const userId = '507f1f77bcf86cd799439011';
const sessionCookie = `pulseworks_session=${createSessionToken(userId)}`;
let httpServer;
let socketServer;
let serverUrl;
const clients = new Set();

function connect(options = {}) {
  const socket = createClient(serverUrl, {
    path: '/api/socket.io',
    transports: ['websocket'],
    reconnection: false,
    ...options,
  });
  clients.add(socket);
  return socket;
}

function waitForEvent(socket, eventName) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${eventName}.`)), 2000);
    socket.once(eventName, (payload) => {
      clearTimeout(timeout);
      resolve(payload);
    });
  });
}

beforeAll(async () => {
  vi.spyOn(User, 'findById').mockResolvedValue({
    _id: { toString: () => userId },
    name: 'Taylor User',
    isActive: true,
  });
  httpServer = createServer(app);
  socketServer = initializeRealtime(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  serverUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

afterAll(async () => {
  for (const client of clients) client.disconnect();
  await new Promise((resolve) => socketServer.close(resolve));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('authenticated workspace realtime events', () => {
  it('rejects clients without a valid session cookie', async () => {
    const socket = connect();
    const error = await waitForEvent(socket, 'connect_error');

    expect(error.message).toBe('UNAUTHENTICATED');
    socket.disconnect();
  });

  it('rejects session cookies presented by an unapproved origin', async () => {
    const socket = connect({
      extraHeaders: { Cookie: sessionCookie, Origin: 'https://untrusted.example' },
    });
    const error = await waitForEvent(socket, 'connect_error');

    expect(error.message).toBe('ORIGIN_NOT_ALLOWED');
    socket.disconnect();
  });

  it('sends bounded message history and broadcasts validated chat messages', async () => {
    const socket = connect({ extraHeaders: { Cookie: sessionCookie } });
    const history = waitForEvent(socket, 'workspace:history');
    await expect(history).resolves.toMatchObject({ activities: expect.any(Array), messages: expect.any(Array) });

    const invalidMessage = new Promise((resolve) => {
      socket.emit('chat:send', { text: '   ' }, resolve);
    });
    await expect(invalidMessage).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_MESSAGE' },
    });

    const incomingMessage = waitForEvent(socket, 'chat:new');
    const acknowledgement = new Promise((resolve) => {
      socket.emit('chat:send', { text: '  Hello workspace  ' }, resolve);
    });
    const [message, response] = await Promise.all([incomingMessage, acknowledgement]);

    expect(message).toMatchObject({
      text: 'Hello workspace',
      actor: { id: userId, name: 'Taylor User' },
    });
    expect(response).toMatchObject({ ok: true, data: { id: message.id } });
  });
});
