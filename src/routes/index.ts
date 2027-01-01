import { Router } from 'express';
import authRoutes from '../modules/auth/routes/auth.routes';
import { healthRouter } from '../modules/health/health.routes';
import subscriptionRoutes from '../modules/subscription/routes/subscription.routes';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRoutes);
apiRouter.use('/subscriptions', subscriptionRoutes);
