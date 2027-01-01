import { setAccountDisabled } from './account.service';
import { Router } from 'express';
import { z } from 'zod';
import type { Model } from 'mongoose';
import { authenticate } from '../../middlewares/authenticate';
import { authorize } from '../../middlewares/authorize';
import { UserRole } from '../../types/enums';
import { UserModel } from '../auth/models/user.models';
import { AuditModel } from '../audit/models/audit.models';
import { SubscriptionModel } from '../subscription/models/subscription.model';
import { WebsiteModel } from '../website/models/website.model';

const router = Router();
router.use(authenticate, authorize(UserRole.ADMIN));
const pagination = z.object({
  page: z.coerce.number().int().positive().max(1000000).default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});
function list<T>(path: string, model: Model<T>, fields: string) {
  router.get(path, async (req, res, next) => {
    try {
      const { page, limit } = pagination.parse(req.query);
      const [items, total] = await Promise.all([
        model
          .find()
          .select(fields)
          .sort({ _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        model.countDocuments(),
      ]);
      res.json({ success: true, data: { items, page, limit, total } });
    } catch (error) {
      next(error);
    }
  });
}
const auditFields = 'websiteId userId status scheduledAt startedAt completedAt attempts score';
list('/users', UserModel, 'name email role createdAt disabledAt');
const accountStatus = z.object({ disabled: z.boolean() }).strict();
router.patch('/users/:userId/status', async (req, res, next) => {
  try {
    const id = z
      .string()
      .regex(/^[a-f0-9]{24}$/i)
      .parse(req.params.userId);
    const { disabled } = accountStatus.parse(req.body);
    const data = await setAccountDisabled(id, disabled);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});
list('/subscriptions', SubscriptionModel, 'userId plan status currentPeriodStart currentPeriodEnd');
list('/audits', AuditModel, auditFields);
router.get('/stats', async (_req, res, next) => {
  try {
    const [users, subscriptions, activeWebsites, audits, recentFailures] = await Promise.all([
      UserModel.countDocuments(),
      SubscriptionModel.aggregate([
        {
          $group: {
            _id: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$status', 'active'] },
                    { $gt: ['$currentPeriodEnd', new Date()] },
                  ],
                },
                '$plan',
                'free',
              ],
            },
            count: { $sum: 1 },
          },
        },
      ]),
      WebsiteModel.countDocuments({ status: 'active' }),
      AuditModel.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      AuditModel.find({ status: 'failed', completedAt: { $gte: new Date(Date.now() - 86400000) } })
        .sort({ completedAt: -1 })
        .limit(10)
        .select(auditFields)
        .lean(),
    ]);
    res.json({
      success: true,
      data: { users, subscriptions, activeWebsites, audits, recentFailures },
    });
  } catch (error) {
    next(error);
  }
});
export default router;
