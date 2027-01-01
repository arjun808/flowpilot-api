import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema } from '../schemas/auth.schema';
import { createPasswordResetToken, loginUser, logoutUser, refreshTokens, registerUser, resetPassword } from '../service/auth.service';
import { UserModel } from '../models/user.models';
import { UnauthorizedError } from '../../../errors/api-error';
import { sendPasswordResetEmail } from '../../../services/email.service';
import { logger } from '../../../config/logger';
import { setRefreshCookie, clearRefreshCookie }
  from '../../../utils/auth-cookie';


export async function register(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const input = registerSchema.parse(req.body);
    const user = await registerUser(input);

    res.status(201).json({
      success: true,
      data: user,
    });
  } catch (error) {
    next(error);
  }
}


export async function login(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const input = loginSchema.parse(req.body);
    const result = await loginUser(input);

  setRefreshCookie(res, result.refreshToken);

res.status(200).json({
  success: true,
  data: { accessToken: result.accessToken },
});
  } catch (error) {
    next(error);
  }
}


export const refresh: RequestHandler = async (req, res, next) => {
  try {
    const refreshToken = req.cookies?.refreshToken;

    if (typeof refreshToken !== 'string') {
      throw new UnauthorizedError('Refresh token required');
    }

    const result = await refreshTokens(refreshToken);
    setRefreshCookie(res, result.refreshToken);

    res.status(200).json({
      success: true,
      data: { accessToken: result.accessToken },
    });
  } catch (err) {
    next(err);
  }
};

export async function getMe(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.auth) {
      throw new UnauthorizedError('Authentication required');
    }

    const user = await UserModel.findById(req.auth.userId)
      .select('name email role');

    if (!user) {
      throw new UnauthorizedError('User not found');
    }

    res.status(200).json({
      success: true,
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function logout(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.auth) {
      throw new UnauthorizedError('Authentication required');
    }

    await logoutUser(
      req.auth.userId,
      req.auth.sessionId
    );
    clearRefreshCookie(res);

    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (error) {
    next(error);
  }
}

export const forgotPassword: RequestHandler = async (req, res, next) => {
  try {
    const { email } = forgotPasswordSchema.parse(req.body);
    const reset = await createPasswordResetToken(email);

    if (reset) {
      try {
        await sendPasswordResetEmail(reset.email, reset.token);
      } catch {
        logger.error('Password reset email delivery failed');
      }
    }

    res.status(200).json({
      success: true,
      message: 'If the account exists, a reset link will be sent.',
    });
  } catch (err) {
    next(err);
  }
};

export const resetPasswordController: RequestHandler = async (req, res, next) => {
  try {
    const { token, newPassword } = resetPasswordSchema.parse(req.body);

    await resetPassword(token, newPassword);

    res.status(200).json({
      success: true,
      message: 'Password reset successfully. Please log in again.',
    });
  } catch (err) {
    next(err);
  }
};