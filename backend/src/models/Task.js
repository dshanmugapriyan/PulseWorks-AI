import mongoose from 'mongoose';

const taskSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 80 },
    description: { type: String, required: true, trim: true, minlength: 10, maxlength: 500 },
    priority: { type: String, enum: ['low', 'medium', 'high', 'critical'], required: true },
    status: {
      type: String,
      enum: ['queued', 'running', 'review', 'completed'],
      default: 'queued',
      required: true,
    },
    category: {
      type: String,
      enum: ['automation', 'inference', 'pipeline', 'audit', 'research'],
      required: true,
    },
    agentPipeline: {
      type: String,
      enum: ['Orchestrator', 'CodeSynth', 'DataPulse', 'SentinelQA'],
      required: true,
    },
    maxTokens: { type: Number, min: 256, max: 128000, required: true },
    dueDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    attachmentUrl: {
      type: String,
      validate: {
        validator: (url) => url === undefined || /^https:\/\/res\.cloudinary\.com\//.test(url),
        message: 'Task attachments must use a secure Cloudinary URL.',
      },
    },
    attachmentName: { type: String, maxlength: 255 },
    attachmentMimeType: {
      type: String,
      enum: [
        'image/jpeg',
        'image/png',
        'image/gif',
        'image/webp',
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'text/plain',
      ],
    },
    attachmentKind: { type: String, enum: ['image', 'document'] },
    tags: {
      type: [{ type: String, trim: true, lowercase: true, minlength: 2, maxlength: 20 }],
      validate: [
        { validator: (tags) => tags.length >= 1 && tags.length <= 5, message: 'Tasks require 1 to 5 tags.' },
        { validator: (tags) => new Set(tags).size === tags.length, message: 'Tags must be unique.' },
      ],
      required: true,
    },
    requireHumanApproval: { type: Boolean, required: true },
    progress: { type: Number, min: 0, max: 100, default: 0, required: true },
  },
  { timestamps: true, strict: 'throw' },
);

taskSchema.pre('validate', function enforceApproval() {
  if ((this.priority === 'critical' || this.maxTokens > 64000) && !this.requireHumanApproval) {
    this.invalidate('requireHumanApproval', 'This task requires human approval.');
  }
});

export const Task = mongoose.model('Task', taskSchema);
