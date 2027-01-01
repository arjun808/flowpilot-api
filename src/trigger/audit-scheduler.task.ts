import { reconcileRecommendations } from '../modules/audit/services/recommendation-queue';
import { schedules } from '@trigger.dev/sdk';
import { connectDB } from './audit.task';
import { AuditModel } from '../modules/audit/models/audit.models';
import { scheduleDueAudits, dispatchAudit } from '../modules/audit/services/audit-scheduler';

export const auditSchedulerTask = schedules.task({
  id: 'audit-scheduler',
  cron: '*/5 * * * *',
  maxDuration: 120,

  queue: { concurrencyLimit: 1 },

  run: async () => {
    await connectDB();

    // Close stale jobs that never recovered after a worker crash.
    await AuditModel.updateMany(
      {
        status: 'running',
        leaseExpiresAt: { $lte: new Date() },
      },
      {
        $set: {
          status: 'failed',
          completedAt: new Date(),
          leaseExpiresAt: null,
          error: 'Worker lease expired',
        },
      },
    );

    await scheduleDueAudits();

    const audits = await AuditModel.find({
      status: 'pending',
      nextAttemptAt: { $lte: new Date() },
    })
      .sort({ priority: 1, scheduledAt: 1 })
      .limit(25);

    let dispatched = 0;
    for (const audit of audits)
      if (await dispatchAudit(String(audit._id), audit.priority)) dispatched++;
    await reconcileRecommendations();
    return { dispatched };
  },
});
