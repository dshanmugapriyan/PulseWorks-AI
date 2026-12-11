import { z } from 'zod';

const plainText = (min, max, label) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} cannot exceed ${max} characters.`)
    .refine((value) => !/[<>]/.test(value), `${label} must be plain text.`);

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date must use YYYY-MM-DD format.')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }, 'Due date must be a valid calendar date.');

const taskFields = {
  title: plainText(3, 80, 'Title').refine(
    (value) => /^[a-zA-Z0-9]/.test(value),
    'Title must start with a letter or number.',
  ),
  description: plainText(10, 500, 'Description'),
  priority: z.enum(['low', 'medium', 'high', 'critical']),
  category: z.enum(['automation', 'inference', 'pipeline', 'audit', 'research']),
  agentPipeline: z.enum(['Orchestrator', 'CodeSynth', 'DataPulse', 'SentinelQA']),
  maxTokens: z.number().int().min(256).max(128000),
  dueDate: isoDate,
  attachmentUrl: z
    .string()
    .url()
    .refine((value) => {
      try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname === 'res.cloudinary.com';
      } catch {
        return false;
      }
    }, 'Attachment must use a secure Cloudinary URL.')
    .optional(),
  tags: z
    .array(z.string().trim().toLowerCase().min(2).max(20).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/))
    .min(1)
    .max(5)
    .refine((tags) => new Set(tags).size === tags.length, 'Tags must be unique.'),
  requireHumanApproval: z.boolean(),
};

function enforceApproval(data, context) {
  if ((data.priority === 'critical' || data.maxTokens > 64000) && !data.requireHumanApproval) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['requireHumanApproval'],
      message: 'Critical or high-token tasks require human approval.',
    });
  }
}

const fullTaskSchema = z.object(taskFields).superRefine(enforceApproval);

export const createTaskSchema = fullTaskSchema.superRefine((data, context) => {
  const today = new Date().toISOString().slice(0, 10);
  if (data.dueDate < today) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['dueDate'],
      message: 'Due date cannot be in the past.',
    });
  }
});

export const updateTaskSchema = z
  .object({
    ...taskFields,
    status: z.enum(['queued', 'running', 'review', 'completed']),
    progress: z.number().int().min(0).max(100),
  })
  .partial();

const userFields = {
  name: plainText(2, 80, 'Name'),
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  role: z.enum(['admin', 'member']),
  isActive: z.boolean(),
};

export const createUserSchema = z.object({
  ...userFields,
  role: userFields.role.default('member'),
  isActive: userFields.isActive.default(true),
});

const passwordSchema = z.string().min(12).max(128);

export const registerUserSchema = z.object({
  name: plainText(2, 80, 'Name'),
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  password: z.string().min(1).max(128),
});

export const adminCreateUserSchema = createUserSchema.extend({
  password: passwordSchema,
});

export const updateUserSchema = z.object(userFields).partial();

export const taskListQuerySchema = z.object({
  status: z.enum(['queued', 'running', 'review', 'completed']).optional(),
  category: z.enum(['automation', 'inference', 'pipeline', 'audit', 'research']).optional(),
});

export const summarizeTaskSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(2000),
});

export const askAttachmentSchema = z.object({
  taskId: z.string().regex(/^[a-f\d]{24}$/i),
  question: z.string().trim().min(3).max(1000),
});

export function validateCompleteTask(task) {
  return fullTaskSchema.safeParse(task);
}
