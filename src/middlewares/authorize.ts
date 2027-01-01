import type { RequestHandler } from 'express';
import {
  ForbiddenError,
  UnauthorizedError,
} from '../errors/api-error';

type Role = 'user' | 'admin';

export function authorize(...allowedRoles: Role[]): RequestHandler {
  return (req, res, next) => {
    if (!req.auth) {
      return next(new UnauthorizedError('Authentication required'));
    }

    if (!allowedRoles.includes(req.auth.role)) {
      return next(new ForbiddenError('Access denied'));
    }

    next();
  };
}