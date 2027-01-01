import { tasks, idempotencyKeys } from '@trigger.dev/sdk';
import { AuditModel } from '../models/audit.models';

// nextAttemptAt belongs to AI only after the audit itself is complete.
export async function dispatchRecommendations(auditId: string) {
  try {
    const idempotencyKey = await idempotencyKeys.create('recommendations-' + auditId, {
      scope: 'global',
    });
    await tasks.trigger(
      'audit-recommendations',
      { auditId },
      { idempotencyKey, idempotencyKeyTTL: '15m' },
    );
    await AuditModel.updateOne(
      { _id: auditId, aiStatus: 'pending' },
      { $set: { nextAttemptAt: new Date(Date.now() + 900000) } },
    );
  } catch {
    process.emitWarning('Recommendation dispatch deferred ' + auditId);
  }
}
export async function reconcileRecommendations() {
  const pending = await AuditModel.find({
    status: 'completed',
    aiStatus: 'pending',
    nextAttemptAt: { $lte: new Date() },
  })
    .select('_id')
    .sort({ nextAttemptAt: 1 })
    .limit(25);
  for (const item of pending) await dispatchRecommendations(String(item._id));
}
