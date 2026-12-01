import { Router } from 'express';
import mongoose from 'mongoose';
import { Task } from '../models/Task.js';
import {
  createTaskSchema,
  taskListQuerySchema,
  updateTaskSchema,
  validateCompleteTask,
} from '../validation.js';

export const taskRouter = Router();

function serializeTask(task) {
  return {
    id: task._id.toString(),
    title: task.title,
    description: task.description,
    priority: task.priority,
    status: task.status,
    category: task.category,
    agentPipeline: task.agentPipeline,
    maxTokens: task.maxTokens,
    dueDate: task.dueDate,
    tags: task.tags,
    requireHumanApproval: task.requireHumanApproval,
    progress: task.progress,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function parseId(req, res, next) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Resource ID is invalid.' } });
    return;
  }
  next();
}

taskRouter.get('/', async (req, res) => {
  const filter = taskListQuerySchema.parse(req.query);
  const tasks = await Task.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  res.json({ data: tasks.map(serializeTask) });
});

taskRouter.post('/', async (req, res) => {
  const payload = createTaskSchema.parse(req.body);
  const task = await Task.create(payload);
  res.status(201).json({ data: serializeTask(task) });
});

taskRouter.get('/:id', parseId, async (req, res) => {
  const task = await Task.findById(req.params.id);
  if (!task) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found.' } });
    return;
  }
  res.json({ data: serializeTask(task) });
});

taskRouter.patch('/:id', parseId, async (req, res) => {
  const changes = updateTaskSchema.parse(req.body);
  if (Object.keys(changes).length === 0) {
    res.status(400).json({ error: { code: 'EMPTY_UPDATE', message: 'Provide at least one supported field.' } });
    return;
  }

  const task = await Task.findById(req.params.id);
  if (!task) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found.' } });
    return;
  }

  const updatedFields = { ...task.toObject(), ...changes };
  const validation = validateCompleteTask(updatedFields);
  if (!validation.success) {
    throw validation.error;
  }
  Object.assign(task, validation.data);
  if ('status' in changes) task.status = changes.status;
  if ('progress' in changes) task.progress = changes.progress;
  await task.save();
  res.json({ data: serializeTask(task) });
});

taskRouter.delete('/:id', parseId, async (req, res) => {
  const task = await Task.findByIdAndDelete(req.params.id);
  if (!task) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found.' } });
    return;
  }
  res.status(204).end();
});
