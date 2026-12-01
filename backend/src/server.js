import mongoose from 'mongoose';
import { app } from './app.js';

const port = Number(process.env.PORT) || 3001;
const mongoUri = process.env.MONGODB_URI;

if (!mongoUri) {
  throw new Error('MONGODB_URI must be set before starting the API.');
}

try {
  await mongoose.connect(mongoUri);
  app.listen(port, () => {
    console.log(`PulseWorks API listening on port ${port}`);
  });
} catch (error) {
  console.error('Unable to connect to MongoDB:', error);
  process.exitCode = 1;
}
