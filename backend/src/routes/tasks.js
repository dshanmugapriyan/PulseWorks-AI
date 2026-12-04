import { Router } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import { v2 as cloudinary } from 'cloudinary';
import { Task } from '../models/Task.js';
import { requireAuth } from '../middleware/auth.js';
import { publishActivity } from '../realtime.js';
import {
  createTaskSchema,
  taskListQuerySchema,
  updateTaskSchema,
  validateCompleteTask,
} from '../validation.js';

export const taskRouter = Router();
taskRouter.use(requireAuth);

const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
const allowedImageTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

const parseTaskAttachment = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ATTACHMENT_SIZE, files: 1, fields: 1, fieldSize: 100 * 1024, parts: 2 },
  fileFilter(_req, file, callback) {
    if (!allowedImageTypes.has(file.mimetype)) {
      const error = new Error('Only JPEG, PNG, GIF, or WebP images are allowed.');
      error.code = 'INVALID_IMAGE_TYPE';
      callback(error);
      return;
    }
    callback(null, true);
  },
}).single('attachment');

function isSupportedImage(buffer) {
  return (
    (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) ||
    (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
    buffer.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/) !== null ||
    (buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP')
  );
}

function uploadImage(buffer) {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    const error = new Error('Cloudinary is not configured on the API server.');
    error.code = 'CLOUDINARY_NOT_CONFIGURED';
    throw error;
  }

  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true,
  });

  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload_stream(
      { folder: 'pulseworks/tasks', resource_type: 'image' },
      (error, result) => {
        if (error) {
          reject(error);
          return;
        }
        if (!result?.secure_url?.startsWith('https://res.cloudinary.com/')) {
          reject(new Error('Cloudinary did not return a secure image URL.'));
          return;
        }
        resolve(result.secure_url);
      },
    ).end(buffer);
  });
}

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
    attachmentUrl: task.attachmentUrl,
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

taskRouter.post('/', parseTaskAttachment, async (req, res) => {
  let body = req.body;
  if (req.is('multipart/form-data')) {
    if (typeof req.body.task !== 'string') {
      const error = new Error('Multipart task requests must include a JSON task field.');
      error.code = 'INVALID_TASK_PAYLOAD';
      throw error;
    }
    try {
      body = JSON.parse(req.body.task);
    } catch {
      const error = new Error('The task field must contain valid JSON.');
      error.code = 'INVALID_TASK_PAYLOAD';
      throw error;
    }
  }

  const payload = createTaskSchema.parse(body);
  if (req.file) {
    if (!isSupportedImage(req.file.buffer)) {
      const error = new Error('The uploaded file content is not a supported image.');
      error.code = 'INVALID_IMAGE_CONTENT';
      throw error;
    }
    payload.attachmentUrl = await uploadImage(req.file.buffer);
  }

  const task = await Task.create(payload);
  publishActivity({
    type: 'task.created',
    message: `created task "${task.title}"`,
    actor: req.user,
  });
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
  publishActivity({
    type: 'task.updated',
    message: `updated task "${task.title}"`,
    actor: req.user,
  });
  res.json({ data: serializeTask(task) });
});

taskRouter.delete('/:id', parseId, async (req, res) => {
  const task = await Task.findByIdAndDelete(req.params.id);
  if (!task) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found.' } });
    return;
  }
  publishActivity({
    type: 'task.deleted',
    message: `deleted task "${task.title}"`,
    actor: req.user,
  });
  res.status(204).end();
});
