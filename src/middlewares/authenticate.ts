import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { isValidObjectId } from 'mongoose';

import { env } from '../config/env';
import { UnauthorizedError } from '../errors/api-error';
import { SessionModel } from '../modules/auth/models/session.model';
import { UserModel } from '../modules/auth/models/user.models';
import { UserRole } from '../types/enums';

export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const token = req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];

    if (!token) {
      throw new UnauthorizedError('Access token required');
    }

    let payload: string | jwt.JwtPayload;

    try {
      payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedError('Invalid or expired access token');
    }

    if (
      typeof payload === 'string' ||
      typeof payload.sub !== 'string' ||
      typeof payload.sid !== 'string' ||
      !isValidObjectId(payload.sub) ||
      !isValidObjectId(payload.sid)
    ) {
      throw new UnauthorizedError('Invalid access token');
    }

    const session = await SessionModel.exists({
      _id: payload.sid,
      userId: payload.sub,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    });

    if (!session) {
      throw new UnauthorizedError('Session expired or revoked');
    }

    const user = await UserModel.findById(payload.sub);

    if (!user || user.disabledAt || (user.role !== UserRole.USER && user.role !== UserRole.ADMIN)) {
      throw new UnauthorizedError('Invalid user');
    }

    req.auth = {
      userId: payload.sub,
      sessionId: payload.sid,
      role: user.role,
    };

    next();
  } catch (error) {
    next(error);
  }
};
