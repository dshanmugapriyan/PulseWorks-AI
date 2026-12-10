import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { getAllowedOrigins } from './config.js';
import { taskRouter } from './routes/tasks.js';
import { userRouter } from './routes/users.js';
import { authRouter } from './routes/auth.js';
import { aiRouter } from './routes/ai.js';

const allowedOrigins = getAllowedOrigins();

export const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());
app.use((req, res, next) => {
  if (
    process.env.NODE_ENV === 'production' &&
    req.path !== '/api/health' &&
    !req.secure
  ) {
    res.status(426).json({
      error: { code: 'HTTPS_REQUIRED', message: 'Use HTTPS to access this API.' },
    });
    return;
  }
  next();
});
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      const error = new Error('Origin is not allowed by CORS.');
      error.code = 'CORS_ORIGIN_DENIED';
      callback(error);
    },
    credentials: true,
  }),
);
app.use(express.json({ limit: '100kb', strict: true }));

app.get('/', (_req, res) => {
  const dbConnected = mongoose.connection.readyState === 1;
  res.json({
    service: 'PulseWorks AI API',
    status: 'running',
    database: dbConnected ? 'connected' : 'disconnected',
    message: dbConnected
      ? 'Backend is running and connected to MongoDB.'
      : 'Backend is running, database is not connected.',
  });
});

app.get('/api/health', (_req, res) => {
  const dbConnected = mongoose.connection.readyState === 1;
  res.json({
    status: 'ok',
    database: dbConnected ? 'connected' : 'disconnected',
  });
});
app.use('/api/auth', authRouter);
app.use('/api/ai', aiRouter);
app.use('/api/tasks', taskRouter);
app.use('/api/users', userRouter);
app.use(notFoundHandler);
app.use(errorHandler);
