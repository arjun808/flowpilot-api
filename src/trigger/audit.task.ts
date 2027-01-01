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
    const claim = await withPlan(String(candidate.userId), async (session) => {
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

      if (!website) {
        await AuditModel.updateOne(
          { _id: audit._id, triggerRunId: ctx.run.id },
          {
            $set: {
              status: 'failed',
              completedAt: new Date(),
              leaseExpiresAt: null,
              error: 'Website inactive or removed',
            },
          },
          { session },
        );
        return null;
      }
      return { website, audit };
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
          error: null,
        },
      },
    );

    if (saved.modifiedCount)
      await WebsiteModel.updateOne({ _id: website._id }, { $max: { lastAuditAt: new Date() } });

    return { auditId: payload.auditId, score: result.score };
  },

  onFailure: async ({ payload, ctx }) => {
    await connectDB();
    await AuditModel.updateOne(
      { _id: payload.auditId, status: 'running', triggerRunId: ctx.run.id },
      {
        $set: {
          status: 'failed',
          completedAt: new Date(),
          leaseExpiresAt: null,
          error: 'Audit failed after retries',
        },
      },
    );
  },
});
