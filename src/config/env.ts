import dotenv from 'dotenv';
import { z } from 'zod';
import { LogLevel, NodeEnv } from '../types/enums';

dotenv.config();

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const mongoUriSchema = z
  .string()
  .trim()
  .refine(
    (value) => value.startsWith('mongodb://') || value.startsWith('mongodb+srv://'),
    'MONGODB_URI must start with mongodb:// or mongodb+srv://',
  );

const envSchema = z
  .object({
    NODE_ENV: z.nativeEnum(NodeEnv).default(NodeEnv.DEVELOPMENT),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    API_PREFIX: z
      .string()
      .min(1)
      .default('/api/v1')
      .transform((value) => {
        const normalized = value.startsWith('/') ? value : `/${value}`;
        return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
      }),
    LOG_LEVEL: z.nativeEnum(LogLevel).optional(),
    MONGODB_URI: mongoUriSchema.optional(),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    RAZORPAY_KEY_ID: z.string().startsWith('rzp_test_'),
RAZORPAY_KEY_SECRET: z.string().min(1),
    BREVO_API_KEY: z.string().min(1),
    RAZORPAY_WEBHOOK_SECRET: z.string().min(32),
EMAIL_FROM: z.string().email(),
FRONTEND_URL: z.string().url(),
    CORS_ORIGINS: z
      .string()
      .default('*')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    BODY_LIMIT: z.string().min(1).default('1mb'),
    TRUST_PROXY: z.union([booleanString, z.coerce.number().int().min(0)]).default('false'),
    RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(15 * 60 * 1000),
    RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(100),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === NodeEnv.PRODUCTION && !data.MONGODB_URI) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MONGODB_URI'],
        message: 'MONGODB_URI is required in production',
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${details}`);
}

const raw = parsed.data;

export const env = {
  ...raw,
  MONGODB_URI:
    raw.MONGODB_URI ??
    (raw.NODE_ENV === NodeEnv.TEST
      ? 'mongodb://127.0.0.1:27017/flowpilot_test'
      : 'mongodb://127.0.0.1:27017/flowpilot'),
  LOG_LEVEL:
    raw.LOG_LEVEL ??
    (raw.NODE_ENV === NodeEnv.TEST
      ? LogLevel.SILENT
      : raw.NODE_ENV === NodeEnv.PRODUCTION
        ? LogLevel.INFO
        : LogLevel.DEBUG),
  isProduction: raw.NODE_ENV === NodeEnv.PRODUCTION,
  isDevelopment: raw.NODE_ENV === NodeEnv.DEVELOPMENT,
  isTest: raw.NODE_ENV === NodeEnv.TEST,
} as const;

export type Env = typeof env;
