import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler } from './middlewares/error-handler';
import { notFoundHandler } from './middlewares/not-found';
import { rateLimiter } from './middlewares/rate-limiter';
import { requestLogger } from './middlewares/request-logger';
import { apiRouter } from './routes';
import cookieParser from 'cookie-parser';
import { handleRazorpayWebhook } from './modules/subscription/controller/webhook.controller';
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestLogger);
  app.use(helmet());
  app.post(
  `${env.API_PREFIX}/subscriptions/webhook`,
  express.raw({ type: 'application/json' }),
  handleRazorpayWebhook
);
  app.use(cookieParser());
  app.use(
    cors({
      origin: env.CORS_ORIGINS.includes('*') ? true : env.CORS_ORIGINS,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: env.BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: env.BODY_LIMIT }));

  app.use(env.API_PREFIX, rateLimiter, apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
