import rateLimit from 'express-rate-limit';
import { env } from '../config/env';
import { sendError } from '../utils/api-response';

export const rateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX_REQUESTS,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => env.isTest,
  handler: (req, res) => {
    sendError(res, 429, 'TOO_MANY_REQUESTS', 'Too many requests, please try again later', {
      requestId: req.requestId,
    });
  },
});

export const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many password reset requests. Try again later.',
  },
});
export const userLimiter = (limit: number) =>
  rateLimit({
    windowMs: 15 * 60000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => req.auth?.userId ?? req.ip ?? 'unknown',
    handler: (req, res) =>
      sendError(res, 429, 'TOO_MANY_REQUESTS', 'Try again later', { requestId: req.requestId }),
  });
