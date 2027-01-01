Object.assign(process.env, {
  NODE_ENV: 'test',
  API_PREFIX: '/api/v1',
  LOG_LEVEL: 'silent',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  RAZORPAY_KEY_ID: 'rzp_test_stub',
  RAZORPAY_KEY_SECRET: 'stub',
  RAZORPAY_WEBHOOK_SECRET: 'c'.repeat(40),
  BREVO_API_KEY: 'stub',
  EMAIL_FROM: 'test@example.org',
  FRONTEND_URL: 'http://localhost',
  MONGODB_URI: 'mongodb://localhost/test',
});
jest.mock('../src/config/razorpay', () => ({ razorpay: { orders: { create: jest.fn() } } }));
jest.mock('@google/genai', () => ({ GoogleGenAI: jest.fn() }));
jest.mock('@trigger.dev/sdk', () => ({
  tasks: { trigger: jest.fn() },
  idempotencyKeys: { create: jest.fn(async (key) => key) },
  task: (config: unknown) => config,
  schedules: { task: (config: unknown) => config },
}));
