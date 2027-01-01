import { UserModel } from '../../auth/models/user.models';
import { tasks, idempotencyKeys } from '@trigger.dev/sdk';
import { WebsiteModel } from '../../website/models/website.model';
import { withPlan, reconcileExpired } from '../../website/utils/enforce-website-limit';
import { AuditModel } from '../models/audit.models';
import { NotFoundError, ConflictError } from '../../../errors/api-error';

export function queueAudit(userId: string, websiteId: string) {
  return withPlan(userId, async (session, limits) => {
    if (!(await UserModel.exists({ _id: userId, disabledAt: null }).session(session)))
      throw new ConflictError('Account unavailable');
    const site = await WebsiteModel.findOne({ _id: websiteId, userId }).session(session);
    if (!site) throw new NotFoundError('Website not found');
    const now = new Date();
    if (site.status !== 'active' || site.nextAuditAt > now)
      throw new ConflictError('Website is paused or not due');
    if (
      await AuditModel.exists({ websiteId, status: { $in: ['pending', 'running'] } }).session(
        session,
      )
    )
      throw new ConflictError('Audit already queued');
    const audit = new AuditModel({
      userId,
      websiteId,
      scheduledAt: site.nextAuditAt,
      priority: limits.priority,
      nextAttemptAt: now,
    });
    site.lastQueuedAt = now;
    site.nextAuditAt = new Date(now.getTime() + limits.auditIntervalMinutes * 60000);
    await site.save({ session });
    return audit.save({ session });
  });
}

export async function dispatchAudit(auditId: string, priority: number) {
  try {
    const idempotencyKey = await idempotencyKeys.create('audit-' + auditId, { scope: 'global' });
    await tasks.trigger(
      'website-audit',
      { auditId },
      { idempotencyKey, priority: priority === 1 ? 120 : 0, idempotencyKeyTTL: '15m' },
    );
    // Allow other batches through while waiting for a worker.
    await AuditModel.updateOne(
      { _id: auditId, status: 'pending' },
      { $set: { nextAttemptAt: new Date(Date.now() + 900000) } },
    );
    return true;
  } catch {
    process.emitWarning('Audit dispatch deferred ' + auditId);
    return false;
  }
}

export async function scheduleDueAudits() {
  await reconcileExpired();

  // Exclude busy sites before limiting the batch so long queues cannot starve later sites.
  const websites = await WebsiteModel.aggregate([
    { $match: { status: 'active', nextAuditAt: { $lte: new Date() } } },
    { $sort: { nextAuditAt: 1 } },
    {
      $lookup: {
        from: AuditModel.collection.name,
        localField: '_id',
        foreignField: 'websiteId',
        pipeline: [
          { $match: { status: { $in: ['pending', 'running'] } } },
          { $project: { _id: 1 } },
          { $limit: 1 },
        ],
        as: 'busy',
      },
    },
    { $match: { 'busy.0': { $exists: false } } },
    {
      $lookup: {
        from: UserModel.collection.name,
        localField: 'userId',
        foreignField: '_id',
        pipeline: [{ $match: { disabledAt: null } }, { $project: { _id: 1 } }],
        as: 'owner',
      },
    },
    { $match: { 'owner.0': { $exists: true } } },
    { $limit: 25 },
  ]);

  for (const website of websites) {
    try {
      await queueAudit(String(website.userId), String(website._id));
    } catch (error) {
      if (!(error instanceof ConflictError || error instanceof NotFoundError)) throw error;
    }
  }
}
