import type { Request, Response } from 'express';
import { HealthState } from '../../types/enums';
import { sendSuccess } from '../../utils/api-response';
import { type HealthService, healthService as defaultHealthService } from './health.service';

export class HealthController {
  constructor(private readonly service: HealthService = defaultHealthService) {}

  getHealth = (_req: Request, res: Response): void => {
    const health = this.service.getHealthStatus();
    const message = health.status === HealthState.OK ? 'Service is healthy' : 'Service is degraded';

    sendSuccess(res, health, 200, { message });
  };
}

export const healthController = new HealthController();
