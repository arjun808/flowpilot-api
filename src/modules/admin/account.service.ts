import mongoose from 'mongoose';
import { ForbiddenError, NotFoundError } from '../../errors/api-error';
import { UserRole } from '../../types/enums';
import { UserModel } from '../auth/models/user.models';
import { SessionModel } from '../auth/models/session.model';
import { AuditModel } from '../audit/models/audit.models';
import { SubscriptionModel } from '../subscription/models/subscription.model';

export async function setAccountDisabled(userId: string, disabled: boolean) {
  return mongoose.connection.transaction(async (session) => {
    const user = await UserModel.findById(userId).select('role disabledAt').session(session);
    if (!user) throw new NotFoundError('User not found');
    if (user.role !== UserRole.USER)
      throw new ForbiddenError('Administrator accounts are protected');
    if (Boolean(user.disabledAt) === disabled)
      return { _id: user._id, disabledAt: user.disabledAt ?? null };
    const now = new Date();
    const disabledAt = disabled ? now : null;
    // Use the same subscription write as audit reservations and worker claims.
    await SubscriptionModel.updateOne({ userId }, { $inc: { websiteRevision: 1 } }, { session });
    await UserModel.updateOne(
      { _id: user._id, role: UserRole.USER },
      {
        $set: { disabledAt },
        $inc: { __v: 1 },
        ...(disabled ? { $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1 } } : {}),
      },
      { session },
    );
    if (disabled) {
      await SessionModel.updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: now } },
        { session },
      );
      await AuditModel.updateMany(
        { userId, status: 'pending' },
        { $set: { status: 'failed', completedAt: now, error: 'Account disabled' } },
        { session },
      );
    }
    return { _id: user._id, disabledAt };
  });
}
