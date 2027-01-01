import { randomUUID } from 'node:crypto';
import { getSubscription } from '../../subscription/service/subscription.service';
import { generateRecommendations } from './ai-recommendation.service';
import { ApiError, ForbiddenError, NotFoundError, ConflictError } from '../../../errors/api-error';
import { AuditModel } from '../models/audit.models';
import { sanitizeAuditReport } from '../utils/sanitize-report';

export async function getOrGenerateRecommendations(userId: string, auditId: string) {
  const { limits } = await getSubscription(userId);

  if (!limits.aiEnabled) {
    throw new ForbiddenError('Upgrade your plan to access AI recommendations');
  }

  const audit = await AuditModel.findOne({ _id: auditId, userId });

  if (!audit) throw new NotFoundError('Audit not found');
  if (audit.status !== 'completed' || !audit.report) {
    throw new ConflictError('Audit is not completed yet');
  }

  if (audit.aiRecommendations) return audit.aiRecommendations;

  const runId = randomUUID();
  const claimed = await AuditModel.findOneAndUpdate(
    {
      _id: auditId,
      userId,
      aiRecommendations: null,
      $or: [{ aiLeaseExpiresAt: null }, { aiLeaseExpiresAt: { $lte: new Date() } }],
    },
    { $set: { aiRunId: runId, aiLeaseExpiresAt: new Date(Date.now() + 120_000) } },
    { new: true },
  );

  if (!claimed) throw new ConflictError('Recommendations are being generated');

  try {
    const result = await generateRecommendations(sanitizeAuditReport(audit.report)).catch(() => {
      throw new ApiError('Recommendations unavailable', 502);
    });
    if (!(await getSubscription(userId)).limits.aiEnabled)
      throw new ForbiddenError('Subscription expired');

    await AuditModel.updateOne(
      { _id: auditId, userId, aiRunId: runId },
      { $set: { aiRecommendations: result } },
    );

    return result;
  } finally {
    await AuditModel.updateOne(
      { _id: auditId, userId, aiRunId: runId },
      { $set: { aiRunId: null, aiLeaseExpiresAt: null } },
    );
  }
}
