import type { ErrorRequestHandler } from 'express';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ApiError } from '../errors/api-error';
import { sendError } from '../utils/api-response';

interface MalformedJsonError extends SyntaxError {
  status?: number;
  body?: unknown;
}

interface MongoDuplicateKeyError extends Error {
  code: number;
  keyValue?: Record<string, unknown>;
}

function isMalformedJsonError(err: unknown): err is MalformedJsonError {
  return err instanceof SyntaxError && 'body' in err && (err as MalformedJsonError).status === 400;
}

function isDuplicateKeyError(err: unknown): err is MongoDuplicateKeyError {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: unknown }).code === 11000
  );
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const requestId = req.requestId;

  if (err instanceof ApiError) {
    if (err.statusCode >= 500) {
      logger.error({ err, requestId }, err.message);
    } else {
      logger.warn({ code: err.code, statusCode: err.statusCode, requestId }, err.message);
    }

    sendError(res, err.statusCode, err.code, err.message, {
      details: err.details,
      requestId,
    });
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));

    logger.warn({ requestId, details }, 'Request validation failed');
    sendError(res, 400, 'VALIDATION_ERROR', 'Request validation failed', { details, requestId });
    return;
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((fieldError) => ({
      path: fieldError.path,
      message: fieldError.message,
    }));

    logger.warn({ requestId, details }, 'Database validation failed');
    sendError(res, 400, 'VALIDATION_ERROR', 'Database validation failed', { details, requestId });
    return;
  }

  if (err instanceof mongoose.Error.CastError) {
    logger.warn({ requestId, path: err.path }, 'Invalid identifier format');
    sendError(res, 400, 'INVALID_IDENTIFIER', `Invalid value for field '${err.path}'`, {
      requestId,
    });
    return;
  }

  if (isDuplicateKeyError(err)) {
    const fields = err.keyValue ? Object.keys(err.keyValue) : [];
    logger.warn({ requestId, fields }, 'Duplicate key error');
    sendError(res, 409, 'DUPLICATE_KEY', 'A resource with the same unique value already exists', {
      details: fields.length > 0 ? { fields } : undefined,
      requestId,
    });
    return;
  }

  if (isMalformedJsonError(err)) {
    logger.warn({ requestId }, 'Malformed JSON payload');
    sendError(res, 400, 'INVALID_JSON', 'Request body contains invalid JSON', { requestId });
    return;
  }

  logger.error({ err, requestId }, 'Unhandled server error');

  const message = env.isProduction
    ? 'An unexpected error occurred'
    : err instanceof Error
      ? err.message
      : 'Internal server error';

  sendError(res, 500, 'INTERNAL_SERVER_ERROR', message, { requestId });
};
