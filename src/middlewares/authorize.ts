import type { RequestHandler } from 'express';
import {
  ForbiddenError,
  UnauthorizedError,
} from '../errors/api-error';
import type { UserRole } from '../types/enums';

export function authorize(...allowedRoles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      return next(new UnauthorizedError('Authentication required'));
    }

    if (!allowedRoles.includes(req.auth.role)) {
      return next(new ForbiddenError('Access denied'));
    }

    next();
  };
}