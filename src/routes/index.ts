import adminRoutes from '../modules/admin/admin.routes';
import { Router } from 'express';
import authRoutes from '../modules/auth/routes/auth.routes';
import { healthRouter } from '../modules/health/health.routes';
import subscriptionRoutes from '../modules/subscription/routes/subscription.routes';
import websiteRoutes from '../modules/website/routes/website.routes';
import auditRoutes from '../modules/audit/routes/audit.routes';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRoutes);
apiRouter.use('/subscriptions', subscriptionRoutes);

apiRouter.use('/websites', websiteRoutes);
apiRouter.use('/audits', auditRoutes);

apiRouter.use('/admin', adminRoutes);
