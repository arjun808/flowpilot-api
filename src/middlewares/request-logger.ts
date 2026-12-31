import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import pinoHttp from 'pino-http';
import { logger } from '../config/logger';

const REQUEST_ID_HEADER = 'x-request-id';

function resolveRequestId(rawHeader: string | string[] | undefined): string {
  const value = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const trimmed = value?.trim();

  if (trimmed && trimmed.length > 0 && trimmed.length <= 128) {
    return trimmed;
  }

  return randomUUID();
}

export const requestLogger = pinoHttp({
  logger,
  genReqId: (req, res) => {
    const id = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
    (req as Request).requestId = id;
    res.setHeader('X-Request-Id', id);
    return id;
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) {
      return 'error';
    }
    if (res.statusCode >= 400) {
      return 'warn';
    }
    return 'info';
  },
});
