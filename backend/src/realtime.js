import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import { readSessionCookie, verifySessionToken } from './auth.js';
import { getAllowedOrigins } from './config.js';
import { User } from './models/User.js';

const HISTORY_LIMIT = 50;
const CHAT_LIMIT = 100;
const activities = [];
const messages = [];

export function publishActivity({ type, message, actor }) {
  const activity = {
    id: randomUUID(),
    type,
    message,
    actor: { id: actor._id.toString(), name: actor.name },
    createdAt: new Date().toISOString(),
  };
  activities.unshift(activity);
  activities.length = Math.min(activities.length, HISTORY_LIMIT);
  realtime?.to('workspace').emit('activity:new', activity);
}

let realtime;

export function initializeRealtime(httpServer) {
  const allowedOrigins = getAllowedOrigins();
  realtime = new Server(httpServer, {
    path: '/api/socket.io',
    cors: { origin: allowedOrigins, credentials: true },
    allowRequest(req, callback) {
      if (
        process.env.NODE_ENV === 'production' &&
        req.headers['x-forwarded-proto']?.split(',')[0].trim() !== 'https'
      ) {
        callback('HTTPS_REQUIRED', false);
        return;
      }
      callback(null, true);
    },
  });

  realtime.use(async (socket, next) => {
    try {
      const origin = socket.handshake.headers.origin;
      if (origin && !allowedOrigins.includes(origin)) {
        next(new Error('ORIGIN_NOT_ALLOWED'));
        return;
      }

      const token = readSessionCookie(socket.request);
      const claims = token ? verifySessionToken(token) : null;
      if (!claims) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }

      const user = await User.findById(claims.sub);
      if (!user || !user.isActive) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }
      socket.data.user = { id: user._id.toString(), name: user.name };
      next();
    } catch (error) {
      next(error);
    }
  });

  realtime.on('connection', (socket) => {
    socket.join('workspace');
    socket.emit('workspace:history', { activities, messages });
    let messageWindowStartedAt = Date.now();
    let messageCount = 0;

    socket.on('chat:send', (payload, acknowledge) => {
      const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
      const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
      if (!text || text.length > 1000) {
        respond({
          ok: false,
          error: { code: 'INVALID_MESSAGE', message: 'Messages must contain 1 to 1000 characters.' },
        });
        return;
      }

      const now = Date.now();
      if (now - messageWindowStartedAt >= 10_000) {
        messageWindowStartedAt = now;
        messageCount = 0;
      }
      if (messageCount >= 20) {
        respond({
          ok: false,
          error: { code: 'RATE_LIMITED', message: 'Please wait before sending more messages.' },
        });
        return;
      }
      messageCount += 1;

      const chatMessage = {
        id: randomUUID(),
        text,
        actor: socket.data.user,
        createdAt: new Date().toISOString(),
      };
      messages.push(chatMessage);
      messages.splice(0, Math.max(0, messages.length - CHAT_LIMIT));
      realtime.to('workspace').emit('chat:new', chatMessage);
      respond({ ok: true, data: chatMessage });
    });
  });

  return realtime;
}
