import { env } from '../../config/env';
import { DatabaseStatus, HealthState } from '../../types/enums';
import {
  type HealthRepository,
  healthRepository as defaultHealthRepository,
} from './health.repository';

export interface HealthStatus {
  status: HealthState;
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
      status: dbStatus === DatabaseStatus.CONNECTED ? HealthState.OK : HealthState.DEGRADED,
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
