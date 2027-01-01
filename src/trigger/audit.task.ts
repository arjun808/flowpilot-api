import { dispatchRecommendations } from '../modules/audit/services/recommendation-queue';
import { UserModel } from '../modules/auth/models/user.models';
import { withPlan } from '../modules/website/utils/enforce-website-limit';
import { task } from '@trigger.dev/sdk';
import mongoose from 'mongoose';
import { AuditModel } from '../modules/audit/models/audit.models';
import { WebsiteModel } from '../modules/website/models/website.model';
import { runWebsiteAudit } from '../modules/audit/services/audit-engine';

export async function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('Missing MongoDB URI');

  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(uri);
  }
}

export const auditTask = task({
  id: 'website-audit',
  maxDuration: 120,
  queue: { concurrencyLimit: 3 },
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 30000,
  },

  run: async (payload: { auditId: string }, { ctx }) => {
    await connectDB();

    const candidate = await AuditModel.findById(payload.auditId).select('userId');
    if (!candidate) return { skipped: true };
    const claim = await withPlan(String(candidate.userId), async (session, limits) => {
      const audit = await AuditModel.findOneAndUpdate(
        {
          _id: payload.auditId,
          $or: [
            { status: 'pending' },
            { status: 'running', triggerRunId: ctx.run.id, attempts: { $lt: ctx.attempt.number } },
          ],
        },
        {
          $set: {
            status: 'running',
            triggerRunId: ctx.run.id,
            startedAt: new Date(),
            attempts: ctx.attempt.number,
            leaseExpiresAt: new Date(Date.now() + 300_000),
          },
        },
        { new: true, session },
      );

      if (!audit) return null;

      const website = await WebsiteModel.findOne({
        _id: audit.websiteId,
        userId: audit.userId,
        status: 'active',
      }).session(session);

      const enabled = await UserModel.exists({ _id: audit.userId, disabledAt: null }).session(
        session,
      );
      if (!website || !enabled) {
        await AuditModel.updateOne(
          { _id: audit._id, triggerRunId: ctx.run.id },
          {
            $set: {
              status: 'failed',
              completedAt: new Date(),
              leaseExpiresAt: null,
              error: enabled ? 'Website inactive or removed' : 'Account unavailable',
            },
          },
          { session },
        );
        return null;
      }
      return { website, audit, aiEnabled: limits.aiEnabled };
    });
    if (!claim) return { skipped: true };
    const { website, audit } = claim;

    const result = await runWebsiteAudit(website.url);

    const saved = await AuditModel.updateOne(
      { _id: audit._id, status: 'running', triggerRunId: ctx.run.id },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          leaseExpiresAt: null,
          score: result.score,
          report: result.report,
          aiStatus: claim.aiEnabled ? 'pending' : 'skipped',
          nextAttemptAt: new Date(),
          error: null,
        },
      },
    );

    if (saved.modifiedCount && claim.aiEnabled) await dispatchRecommendations(payload.auditId);
    if (saved.modifiedCount)
      await WebsiteModel.updateOne({ _id: website._id }, { $max: { lastAuditAt: new Date() } });

    return { auditId: payload.auditId, score: result.score };
  },

  onFailure: async ({ payload, ctx, error }) => {
    await connectDB();
    await AuditModel.updateOne(
      { _id: payload.auditId, status: 'running', triggerRunId: ctx.run.id },
      {
        $set: {
          status: 'failed',
          completedAt: new Date(),
          leaseExpiresAt: null,
          error: failureReason(error),
        },
      },
    );
  },
});

function failureReason(error: unknown) {
  const reason = error instanceof Error ? error.message : '';
  if (
    [
      'Blocked by robots.txt',
      'Cannot verify robots policy',
      'Website request timed out',
      'Response exceeds 1 MB',
      'Homepage is not reachable',
      'Invalid or excessive redirects',
      'Private or unsafe IP address blocked',
    ].includes(reason)
  )
    return reason;
  return 'Audit failed after retries. Check availability, TLS and crawl permissions.';
}
