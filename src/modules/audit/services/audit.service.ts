import { NotFoundError } from '../../../errors/api-error';
import { getSubscription } from '../../subscription/service/subscription.service';

import { AuditModel } from '../models/audit.models';

export async function listAudits(userId: string) {
  return AuditModel.find({ userId })
    .select('-report -aiRecommendations -aiRunId -aiLeaseExpiresAt -triggerRunId -leaseExpiresAt')
    .sort({ scheduledAt: -1 })
    .limit(50)
    .lean();
}

export async function getAudit(userId: string, auditId: string) {
  const { limits } = await getSubscription(userId);
  const projection =
    '-triggerRunId -leaseExpiresAt -aiRunId -aiLeaseExpiresAt' +
    (limits.aiEnabled ? '' : ' -aiRecommendations');
  const audit = await AuditModel.findOne({ _id: auditId, userId }).select(projection).lean();

  if (!audit) throw new NotFoundError('Audit not found');

  return audit;
}
