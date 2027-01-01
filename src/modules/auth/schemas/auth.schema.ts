import { z } from 'zod';

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).refine(
    value => Buffer.byteLength(value, 'utf8') <= 72,
    'Password must not exceed 72 bytes'
  ),
}).strict();

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).refine(
    value => Buffer.byteLength(value, 'utf8') <= 72,
    'Invalid password'
  ),
}).strict();

export type LoginInput = z.infer<typeof loginSchema>;




export const forgotPasswordSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});


export const resetPasswordSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  newPassword: z.string().min(8).max(72),
});