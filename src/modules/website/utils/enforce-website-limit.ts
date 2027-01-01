import mongoose, { type ClientSession } from 'mongoose';
import { WebsiteModel } from '../models/website.model';
import { SubscriptionModel } from '../../subscription/models/subscription.model';
import { PLANS, type PlanConfig } from '../../subscription/config/plans';
import { PlanType, SubscriptionStatus } from '../../../types/enums';
import { ConflictError, NotFoundError } from '../../../errors/api-error';
import { AuditModel } from '../../audit/models/audit.models';

export async function enforceWebsiteLimit(
  userId: string,
  limits: PlanConfig,
  session: ClientSession,
) {
  const sites = await WebsiteModel.find({ userId }).sort({ createdAt: 1, _id: 1 }).session(session);
  let active = 0;
  for (const site of sites) {
    if (site.status === 'active' && limits.websiteLimit !== null && ++active > limits.websiteLimit)
      site.status = 'paused';
    // Older sites predate lastQueuedAt. Use the actual insert time for overdue cron jobs.
    if (!site.lastQueuedAt) {
      const previous = await AuditModel.findOne({ userId, websiteId: site._id })
        .sort({ createdAt: -1 })
        .select('createdAt')
        .session(session);
      site.lastQueuedAt = previous?.get('createdAt') ?? site.lastAuditAt ?? undefined;
    }
    if (site.lastQueuedAt)
      site.nextAuditAt = new Date(
        site.lastQueuedAt.getTime() + limits.auditIntervalMinutes * 60000,
      );
    await site.save({ session });
  }
  await AuditModel.updateMany(
    { userId, status: 'pending' },
    { $set: { priority: limits.priority } },
    { session },
  );
}

export async function checkCapacity(userId: string, limits: PlanConfig, session: ClientSession) {
  if (
    limits.websiteLimit !== null &&
    (await WebsiteModel.countDocuments({ userId, status: 'active' }).session(session)) >=
      limits.websiteLimit
  )
    throw new ConflictError('Website limit reached. Upgrade your plan.');
}

export async function withPlan<T>(
  userId: string,
  work: (session: ClientSession, limits: PlanConfig) => Promise<T>,
) {
  return mongoose.connection.transaction(async (session) => {
    const sub = await SubscriptionModel.findOneAndUpdate(
      { userId },
      { $inc: { websiteRevision: 1 } },
      { session, new: true },
    );
    if (!sub) throw new NotFoundError('Subscription not found');
    if (
      sub.plan !== PlanType.FREE &&
      (sub.status !== SubscriptionStatus.ACTIVE ||
        !sub.currentPeriodEnd ||
        sub.currentPeriodEnd <= new Date())
    ) {
      sub.plan = PlanType.FREE;
      sub.status = SubscriptionStatus.EXPIRED;
      await sub.save({ session });
      await enforceWebsiteLimit(userId, PLANS.free, session);
    }
    return work(session, PLANS[sub.plan]);
  });
}

export async function reconcileExpired() {
  const expired = await SubscriptionModel.find({
    plan: { $ne: PlanType.FREE },
    $or: [
      { status: { $ne: SubscriptionStatus.ACTIVE } },
      { currentPeriodEnd: null },
      { currentPeriodEnd: { $lte: new Date() } },
    ],
  }).limit(100);
  for (const sub of expired) await withPlan(String(sub.userId), async () => undefined);
}
