import type { DatabaseStatus } from '../../config/database';
import { env } from '../../config/env';
import {
  type HealthRepository,
  healthRepository as defaultHealthRepository,
} from './health.repository';

export interface HealthStatus {
  status: 'ok' | 'degraded';
  service: string;
  environment: string;
  uptimeSeconds: number;
  timestamp: string;
  database: {
    status: DatabaseStatus;
  };
}

export class HealthService {
  constructor(private readonly repository: HealthRepository = defaultHealthRepository) {}

  getHealthStatus(): HealthStatus {
    const dbStatus = this.repository.getDatabaseStatus();

    return {
      status: dbStatus === 'connected' ? 'ok' : 'degraded',
      service: 'flowpilot-api',
      environment: env.NODE_ENV,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      database: {
        status: dbStatus,
      },
    };
  }
}

export const healthService = new HealthService();
