import { task } from '@trigger.dev/sdk';
import { ApiError } from '../errors/api-error';
import { AuditModel } from '../modules/audit/models/audit.models';
import { getOrGenerateRecommendations } from '../modules/audit/services/recommendation.service';
import { connectDB } from './audit.task';

async function finish(auditId: string, aiStatus: 'failed' | 'skipped') {
  await AuditModel.updateOne(
    { _id: auditId, aiStatus: 'pending', aiRecommendations: null },
    { $set: { aiStatus } },
  );
}
export const recommendationTask = task({
  id: 'audit-recommendations',
  maxDuration: 120,
  queue: { concurrencyLimit: 2 },
  retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 10000, maxTimeoutInMs: 60000 },
  run: async ({ auditId }: { auditId: string }) => {
    await connectDB();
    const audit = await AuditModel.findOne({
      _id: auditId,
      status: 'completed',
      aiStatus: 'pending',
      aiRecommendations: null,
    }).select('userId');
    if (!audit) return { skipped: true };
    try {
      await getOrGenerateRecommendations(String(audit.userId), auditId);
      return { generated: true };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.statusCode === 403 || error.statusCode === 404) {
          await finish(auditId, 'skipped');
          return { skipped: true };
        }
        if (
          [
            'AI_ACCESS_DENIED',
            'AI_MODEL_UNAVAILABLE',
            'AI_REQUEST_REJECTED',
            'AI_NOT_CONFIGURED',
          ].includes(error.code)
        ) {
          await finish(auditId, 'failed');
          return { generated: false, reason: error.code };
        }
      }
      // Retry provider outages, contention and quota errors without replaying the crawler.
      throw new Error(error instanceof ApiError ? error.code : 'Recommendation generation failed');
    }
  },
  onFailure: async ({ payload }) => {
    await connectDB();
    await finish(payload.auditId, 'failed');
  },
});
