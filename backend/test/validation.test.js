import { describe, expect, it } from 'vitest';
import {
  createTaskSchema,
  createUserSchema,
  validateCompleteTask,
} from '../src/validation.js';

const taskPayload = {
  title: 'Build task API',
  description: 'Implement secure task endpoints for the workspace.',
  priority: 'high',
  category: 'automation',
  agentPipeline: 'CodeSynth',
  maxTokens: 4096,
  dueDate: new Date().toISOString().slice(0, 10),
  tags: ['api'],
  requireHumanApproval: false,
};

describe('backend request validation', () => {
  it('strips unknown task fields and normalizes tags', () => {
    const result = createTaskSchema.parse({
      ...taskPayload,
      tags: [' API '],
      unexpected: 'discarded',
    });

    expect(result.tags).toEqual(['api']);
    expect(result).not.toHaveProperty('unexpected');
  });

  it('only accepts secure Cloudinary attachment URLs', () => {
    expect(
      createTaskSchema.safeParse({
        ...taskPayload,
        attachmentUrl: 'https://res.cloudinary.com/demo/image/upload/task.png',
      }).success,
    ).toBe(true);
    expect(
      createTaskSchema.safeParse({
        ...taskPayload,
        attachmentUrl: 'http://res.cloudinary.com/demo/image/upload/task.png',
      }).success,
    ).toBe(false);
    expect(
      createTaskSchema.safeParse({
        ...taskPayload,
        attachmentUrl: 'https://example.com/task.png',
      }).success,
    ).toBe(false);
  });

  it('rejects unsafe task text and critical tasks without approval', () => {
    expect(createTaskSchema.safeParse({ ...taskPayload, title: '<script>run</script>' }).success).toBe(false);
    expect(
      createTaskSchema.safeParse({ ...taskPayload, priority: 'critical' }).success,
    ).toBe(false);
  });

  it('allows status updates to tasks with an existing past due date', () => {
    const result = validateCompleteTask({ ...taskPayload, dueDate: '2020-01-01' });
    expect(result.success).toBe(true);
  });

  it('normalizes user email and supplies safe defaults', () => {
    expect(
      createUserSchema.parse({ name: 'Taylor User', email: 'TAYLOR@EXAMPLE.COM' }),
    ).toMatchObject({ email: 'taylor@example.com', role: 'member', isActive: true });
  });
});
