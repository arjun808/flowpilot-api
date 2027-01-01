import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { verifyRazorpayWebhook } from '../utils/verify-webhook';
import { BadRequestError } from '../../../errors/api-error';
import { handleCapturedPayment, handleFailedPayment } from '../service/subscription.service';

const paymentSchema = z.object({
  id: z.string().min(1),
  order_id: z.string().min(1).nullable(),
  amount: z.number().int().positive(),
  currency: z.string(),
  status: z.enum(['captured', 'failed']),
});

export async function handleRazorpayWebhook(req: Request, res: Response, next: NextFunction) {
  try {
    const signature = req.header('x-razorpay-signature');

    if (!signature || !Buffer.isBuffer(req.body) || !verifyRazorpayWebhook(req.body, signature)) {
      res.status(401).json({ message: 'Invalid webhook signature' });
      return;
    }

    let body: unknown;
    try {
      body = JSON.parse(req.body.toString('utf8'));
    } catch {
      throw new BadRequestError('Malformed webhook body');
    }
    const { event } = z.object({ event: z.string().min(1) }).parse(body);
    if (event === 'payment.captured' || event === 'payment.failed') {
      const {
        payload: {
          payment: { entity },
        },
      } = z
        .object({ payload: z.object({ payment: z.object({ entity: paymentSchema }) }) })
        .parse(body);
      if (event !== 'payment.' + entity.status)
        throw new BadRequestError('Inconsistent payment event');
      if (entity.order_id) {
        const handle = entity.status === 'captured' ? handleCapturedPayment : handleFailedPayment;
        await handle({
          orderId: entity.order_id,
          paymentId: entity.id,
          amount: entity.amount,
          currency: entity.currency,
        });
      }
    }

    res.status(200).json({ received: true });
  } catch (error) {
    next(error);
  }
}
