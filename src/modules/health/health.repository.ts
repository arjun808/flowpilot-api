import { type DatabaseStatus, getDatabaseStatus } from '../../config/database';

export interface HealthRepository {
  getDatabaseStatus(): DatabaseStatus;
}

export class MongooseHealthRepository implements HealthRepository {
  getDatabaseStatus(): DatabaseStatus {
    return getDatabaseStatus();
  }
}

export const healthRepository: HealthRepository = new MongooseHealthRepository();
