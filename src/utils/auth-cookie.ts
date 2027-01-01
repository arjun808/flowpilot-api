import type { Response, CookieOptions } from 'express';
import { env } from '../config/env';

const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.isProduction,
  sameSite: 'lax',
  path: env.API_PREFIX + '/auth',
};

export function setRefreshCookie(res: Response, token: string) {
  res.cookie('refreshToken', token, {
    ...cookieOptions,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie('refreshToken', cookieOptions);
}
