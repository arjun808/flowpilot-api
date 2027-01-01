import type { UserRole } from './enums';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      auth?: {
        userId: string;
        sessionId: string;
        role: UserRole;
      };
    }
  }
}

export {};
