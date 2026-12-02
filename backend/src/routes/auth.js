import { Router } from 'express';
import {
  AUTH_COOKIE_NAME,
  createSessionToken,
  hashPassword,
  sessionCookieOptions,
  verifyPassword,
} from '../auth.js';
import { requireAuth } from '../middleware/auth.js';
import { User } from '../models/User.js';
import { loginSchema, registerUserSchema } from '../validation.js';

export const authRouter = Router();

function publicUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
  };
}

function startSession(user, res) {
  res.cookie(AUTH_COOKIE_NAME, createSessionToken(user._id.toString()), sessionCookieOptions());
  res.json({ data: publicUser(user) });
}

authRouter.post('/register', async (req, res) => {
  const payload = registerUserSchema.parse(req.body);
  const user = await User.create({
    name: payload.name,
    email: payload.email,
    passwordHash: await hashPassword(payload.password),
    role: 'member',
    isActive: true,
  });
  res.status(201);
  startSession(user, res);
});

authRouter.post('/login', async (req, res) => {
  const payload = loginSchema.parse(req.body);
  const user = await User.findOne({ email: payload.email }).select('+passwordHash');
  if (!user || !user.isActive || !(await verifyPassword(payload.password, user.passwordHash))) {
    res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } });
    return;
  }
  startSession(user, res);
});

authRouter.post('/logout', (_req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, sessionCookieOptions());
  res.status(204).end();
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ data: publicUser(req.user) });
});
