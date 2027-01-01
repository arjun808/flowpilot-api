import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../../config/env';

export function verifyRazorpayWebhook(
  body: Buffer,
  signature: string
): boolean {
  if (!/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }

  const expected = createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
    .update(body)
    .digest();

  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}