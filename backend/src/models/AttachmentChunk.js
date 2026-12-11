import mongoose from 'mongoose';

const attachmentChunkSchema = new mongoose.Schema(
  {
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Task',
      required: true,
      index: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
      min: 0,
    },
    content: {
      type: String,
      required: true,
    },
    embedding: {
      type: [Number],
      required: true,
    },
  },
  { timestamps: true, strict: 'throw' },
);

attachmentChunkSchema.index({ taskId: 1, chunkIndex: 1 }, { unique: true });

export const AttachmentChunk = mongoose.model('AttachmentChunk', attachmentChunkSchema);
