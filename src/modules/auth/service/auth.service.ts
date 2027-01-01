import bcrypt from 'bcrypt';
import type { LoginInput, RegisterInput } from '../schemas/auth.schema';
import { UserModel } from '../models/user.models';
import { ForbiddenError, UnauthorizedError } from '../../../errors/api-error';
import jwt from 'jsonwebtoken';
import { env } from '../../../config/env';
import { SessionModel } from '../models/session.model';
import mongoose, { isValidObjectId, Types } from 'mongoose';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PlanType, SubscriptionStatus, UserRole } from '../../../types/enums';
import { SubscriptionModel } from '../../subscription/models/subscription.model';

export async function registerUser(input: RegisterInput) {
  const passwordHash = await bcrypt.hash(input.password, 12);
  const session = await mongoose.startSession();

  try {
    const user = await session.withTransaction(async () => {
      const newUser = new UserModel({
        name: input.name,
        email: input.email,
        passwordHash,
        role: UserRole.USER,
      });

      await newUser.save({ session });

      await SubscriptionModel.create(
        [
          {
            userId: newUser._id,
            plan: PlanType.FREE,
            status: SubscriptionStatus.ACTIVE,
          },
        ],
        { session },
      );

      return newUser;
    });

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    };
  } finally {
    await session.endSession();
  }
}

export async function loginUser(input: LoginInput) {
  const user = await UserModel.findOne({
    email: input.email,
  }).select('+passwordHash');

  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new UnauthorizedError('Invalid email or password');
  }

  if (user.disabledAt)
    throw new ForbiddenError('Account disabled. Contact an administrator.', 'ACCOUNT_DISABLED');
  const sessionId = new Types.ObjectId();
  const sid = sessionId.toString();

  const accessToken = jwt.sign({ role: user.role, sid }, env.JWT_ACCESS_SECRET, {
    subject: user.id,
    expiresIn: '15m',
    algorithm: 'HS256',
  });

  const refreshToken = jwt.sign({ sid }, env.JWT_REFRESH_SECRET, {
    subject: user.id,
    jwtid: randomUUID(),
    expiresIn: '7d',
    algorithm: 'HS256',
  });

  // Serialize session creation with suspension, even when bcrypt finished before the admin change.
  await mongoose.connection.transaction(async (session) => {
    const result = await UserModel.updateOne(
      { _id: user._id, disabledAt: null, __v: user.__v, passwordHash: user.passwordHash },
      { $set: { lastLoginAt: new Date() } },
      { session },
    );
    if (!result.matchedCount) throw new UnauthorizedError('Account changed. Sign in again.');
    await new SessionModel({
      _id: sessionId,
      userId: user._id,
      refreshTokenHash: createHash('sha256').update(refreshToken).digest('hex'),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    }).save({ session });
  });
  return { accessToken, refreshToken };
}

export async function refreshTokens(refreshToken: string) {
  let payload: jwt.JwtPayload;

  try {
    const decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET, { algorithms: ['HS256'] });

    if (typeof decoded === 'string') {
      throw new Error('Invalid payload');
    }

    payload = decoded;
  } catch {
    throw new UnauthorizedError('Invalid refresh token');
  }

  const { sub: userId, sid } = payload;

  if (
    typeof userId !== 'string' ||
    typeof sid !== 'string' ||
    !isValidObjectId(userId) ||
    !isValidObjectId(sid)
  ) {
    throw new UnauthorizedError('Invalid refresh token');
  }

  const user = await UserModel.findOne({ _id: userId, disabledAt: null });

  if (!user) {
    throw new UnauthorizedError('User not found');
  }

  const oldHash = createHash('sha256').update(refreshToken).digest('hex');

  const newRefreshToken = jwt.sign({ sid }, env.JWT_REFRESH_SECRET, {
    subject: userId,
    jwtid: randomUUID(),
    expiresIn: '7d',
    algorithm: 'HS256',
  });

  const newHash = createHash('sha256').update(newRefreshToken).digest('hex');

  const session = await SessionModel.findOneAndUpdate(
    {
      _id: sid,
      userId,
      refreshTokenHash: oldHash,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    },
    {
      $set: {
        refreshTokenHash: newHash,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    },
  );

  if (!session) {
    throw new UnauthorizedError('Invalid or expired session');
  }

  const accessToken = jwt.sign({ role: user.role, sid }, env.JWT_ACCESS_SECRET, {
    subject: userId,
    expiresIn: '15m',
    algorithm: 'HS256',
  });

  return {
    accessToken,
    refreshToken: newRefreshToken,
  };
}
export async function createPasswordResetToken(email: string) {
  const token = randomBytes(32).toString('hex');

  const tokenHash = createHash('sha256').update(token).digest('hex');

  const user = await UserModel.findOneAndUpdate(
    { email: email.trim().toLowerCase(), disabledAt: null },
    {
      $set: {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    },
    { new: true },
  );

  if (!user) {
    return null;
  }

  return { email: user.email, token };
}

export async function logoutUser(userId: string, sessionId: string) {
  await SessionModel.updateOne(
    {
      _id: sessionId,
      userId,
      revokedAt: null,
    },
    {
      $set: { revokedAt: new Date() },
    },
  );
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const tokenHash = createHash('sha256').update(token).digest('hex');

  const passwordHash = await bcrypt.hash(newPassword, 12);
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const user = await UserModel.findOneAndUpdate(
        {
          disabledAt: null,
          passwordResetTokenHash: tokenHash,
          passwordResetExpiresAt: { $gt: new Date() },
        },
        {
          $set: { passwordHash },
          $unset: {
            passwordResetTokenHash: '',
            passwordResetExpiresAt: '',
          },
        },
        { new: true, session },
      );

      if (!user) {
        throw new UnauthorizedError('Invalid or expired reset token');
      }

      await SessionModel.updateMany(
        { userId: user._id, revokedAt: null },
        { $set: { revokedAt: new Date() } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
}
