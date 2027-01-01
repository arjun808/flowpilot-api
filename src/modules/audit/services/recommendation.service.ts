import { ZodError } from 'zod';
import { randomUUID } from 'node:crypto';
import { SubscriptionModel } from '../../subscription/models/subscription.model';
import { UserModel } from '../../auth/models/user.models';
import { PLANS } from '../../subscription/config/plans';
import { SubscriptionStatus } from '../../../types/enums';

import { generateRecommendations } from './ai-recommendation.service';
import { ApiError, ForbiddenError, NotFoundError, ConflictError } from '../../../errors/api-error';
import { AuditModel } from '../models/audit.models';
import { sanitizeAuditReport } from '../utils/sanitize-report';

async function canGenerate(userId: string) {
  const sub = await SubscriptionModel.findOne({
    userId,
    status: SubscriptionStatus.ACTIVE,
    currentPeriodEnd: { $gt: new Date() },
  })
    .select('plan')
    .lean();
  return (
    !!sub &&
    PLANS[sub.plan].aiEnabled &&
    !!(await UserModel.exists({ _id: userId, disabledAt: null }))
  );
}

// Only expose fixed diagnostics. SDK errors may contain credentials or request data.
function recommendationFailure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof SyntaxError || error instanceof ZodError)
    return new ApiError('The AI response was incomplete. Try again.', 502, {
      code: 'AI_INVALID_RESPONSE',
    });
  const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
  if (status === 429)
    return new ApiError('The AI service reached its usage limit. Try again later.', 429, {
      code: 'AI_RATE_LIMITED',
    });
  if (status === 401 || status === 403)
    return new ApiError('The AI service denied access.', 503, { code: 'AI_ACCESS_DENIED' });
  if (status === 404)
    return new ApiError('The configured AI model is unavailable.', 503, {
      code: 'AI_MODEL_UNAVAILABLE',
    });
  if (status === 400)
    return new ApiError('The AI service rejected the request.', 502, {
      code: 'AI_REQUEST_REJECTED',
    });
  if (
    status === 408 ||
    status === 504 ||
    (error instanceof Error && /timeout|timed out|abort/i.test(error.name + ' ' + error.message))
  )
    return new ApiError('The AI service timed out. Try again.', 504, { code: 'AI_TIMEOUT' });
  return new ApiError('Recommendations unavailable. Try again later.', 502, {
    code: 'AI_UNAVAILABLE',
  });
}

export async function getOrGenerateRecommendations(userId: string, auditId: string) {
  if (!(await canGenerate(userId))) {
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
    const result = await generateRecommendations(sanitizeAuditReport(audit.report)).catch(
      (error: unknown) => {
        throw recommendationFailure(error);
      },
    );
    if (!(await canGenerate(userId))) throw new ForbiddenError('Subscription expired');

    await AuditModel.updateOne(
      { _id: auditId, userId, aiRunId: runId },
      { $set: { aiRecommendations: result, aiStatus: 'completed' } },
    );

    return result;
  } finally {
    await AuditModel.updateOne(
      { _id: auditId, userId, aiRunId: runId },
      { $set: { aiRunId: null, aiLeaseExpiresAt: null } },
    );
  }
}
