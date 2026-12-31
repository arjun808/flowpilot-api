import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { loginSchema, refreshSchema, registerSchema } from '../schemas/auth.schema';
import { loginUser, refreshTokens, registerUser } from '../service/auth.service';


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

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}


export const refresh: RequestHandler = async (req, res, next) => {
  try {
    const { refreshToken } = refreshSchema.parse(req.body);
    const tokens = await refreshTokens(refreshToken);

    res.status(200).json({ success: true, data: tokens });
  } catch (error) {
    next(error);
  }
};