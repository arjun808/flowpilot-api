import mongoose from 'mongoose';
import { env } from './env';
import { logger } from './logger';

export type DatabaseStatus = 'disconnected' | 'connected' | 'connecting' | 'disconnecting';

const READY_STATE_MAP: Record<number, DatabaseStatus> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

let listenersRegistered = false;

function registerConnectionListeners(): void {
  if (listenersRegistered) {
    return;
  }
  listenersRegistered = true;

  mongoose.connection.on('connected', () => {
    logger.info('MongoDB connected');
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected');
  });

  mongoose.connection.on('error', (err) => {
    logger.error({ err }, 'MongoDB connection error');
  });
}

export async function connectDatabase(): Promise<void> {
  mongoose.set('strictQuery', true);
  registerConnectionListeners();

  if (mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2) {
    return;
  }

  await mongoose.connect(env.MONGODB_URI, {
    autoIndex: !env.isProduction,
    serverSelectionTimeoutMS: 5_000,
  });
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 0) {
    return;
  }

  await mongoose.disconnect();
}

export function getDatabaseStatus(): DatabaseStatus {
  return READY_STATE_MAP[mongoose.connection.readyState] ?? 'disconnected';
}
