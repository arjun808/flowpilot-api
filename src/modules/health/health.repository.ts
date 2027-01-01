import { getDatabaseStatus } from '../../config/database';
import type { DatabaseStatus } from '../../types/enums';

export interface HealthRepository {
  getDatabaseStatus(): DatabaseStatus;
}

export class MongooseHealthRepository implements HealthRepository {
  getDatabaseStatus(): DatabaseStatus {
    return getDatabaseStatus();
  }
}

export const healthRepository: HealthRepository = new MongooseHealthRepository();
