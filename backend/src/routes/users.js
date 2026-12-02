import { Router } from 'express';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { adminCreateUserSchema, updateUserSchema } from '../validation.js';
import { hashPassword } from '../auth.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';

export const userRouter = Router();
userRouter.use(requireAuth, requireAdmin);

function serializeUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function parseId(req, res, next) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Resource ID is invalid.' } });
    return;
  }
  next();
}

userRouter.get('/', async (_req, res) => {
  const users = await User.find().sort({ createdAt: -1 }).limit(100).lean();
  res.json({ data: users.map(serializeUser) });
});

userRouter.post('/', async (req, res) => {
  const payload = adminCreateUserSchema.parse(req.body);
  const user = await User.create({
    name: payload.name,
    email: payload.email,
    role: payload.role,
    isActive: payload.isActive,
    passwordHash: await hashPassword(payload.password),
  });
  res.status(201).json({ data: serializeUser(user) });
});

userRouter.get('/:id', parseId, async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found.' } });
    return;
  }
  res.json({ data: serializeUser(user) });
});

userRouter.patch('/:id', parseId, async (req, res) => {
  const changes = updateUserSchema.parse(req.body);
  if (Object.keys(changes).length === 0) {
    res.status(400).json({ error: { code: 'EMPTY_UPDATE', message: 'Provide at least one supported field.' } });
    return;
  }
  if (req.user._id.equals(req.params.id) && (changes.role === 'member' || changes.isActive === false)) {
    res.status(400).json({
      error: { code: 'SELF_LOCKOUT', message: 'Administrators cannot disable or demote their own account.' },
    });
    return;
  }

  const user = await User.findByIdAndUpdate(req.params.id, changes, {
    new: true,
    runValidators: true,
    context: 'query',
  });
  if (!user) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found.' } });
    return;
  }
  res.json({ data: serializeUser(user) });
});

userRouter.delete('/:id', parseId, async (req, res) => {
  if (req.user._id.equals(req.params.id)) {
    res.status(400).json({
      error: { code: 'SELF_LOCKOUT', message: 'Administrators cannot delete their own account.' },
    });
    return;
  }
  const user = await User.findByIdAndDelete(req.params.id);
  if (!user) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found.' } });
    return;
  }
  res.status(204).end();
});
