import bcrypt from 'bcrypt';
import type { LoginInput, RegisterInput } from '../schemas/auth.schema';
import { UserModel } from '../models/user.models';
import { UnauthorizedError } from '../../../errors/api-error';
import jwt from 'jsonwebtoken';
import { env } from '../../../config/env';
import { SessionModel } from '../models/session.model';
import { Types } from 'mongoose';
import { createHash, randomUUID } from 'crypto';

export async function registerUser(input: RegisterInput) {
  const passwordHash = await bcrypt.hash(input.password, 12);

  const user = await UserModel.create({
    name: input.name,
    email: input.email,
    passwordHash,
    role: 'user',
  });

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
}


export async function loginUser(input: LoginInput) {
  const user = await UserModel.findOne({
    email: input.email,
  }).select('+passwordHash');



  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new UnauthorizedError('Invalid email or password');
  }

const sessionId = new Types.ObjectId();
const sid = sessionId.toString();

const accessToken = jwt.sign(
  { role: user.role, sid },
  env.JWT_ACCESS_SECRET,
  { subject: user.id, expiresIn: '15m', algorithm: 'HS256' }
);

const refreshToken = jwt.sign(
  { sid },
  env.JWT_REFRESH_SECRET,
  {
    subject: user.id,
    jwtid: randomUUID(),
    expiresIn: '7d',
    algorithm: 'HS256',
  }
);

await SessionModel.create({
  _id: sessionId,
  userId: user._id,
  refreshTokenHash: createHash('sha256')
    .update(refreshToken).digest('hex'),
  expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
});

return { accessToken, refreshToken };
}