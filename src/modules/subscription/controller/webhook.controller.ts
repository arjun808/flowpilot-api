import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { verifyRazorpayWebhook } from '../utils/verify-webhook';
import { handleCapturedPayment } from '../service/subscription.service';

const paymentSchema = z.object({
  id: z.string(),
  order_id: z.string(),
  amount: z.number().int().positive(),
  currency: z.string(),
  status: z.literal('captured'),
});

export async function handleRazorpayWebhook(
  req: Request, res: Response, next: NextFunction
) {
  try {
    const signature = req.header('x-razorpay-signature');

    if (!signature || !Buffer.isBuffer(req.body) ||
        !verifyRazorpayWebhook(req.body, signature)) {
      res.status(401).json({ message: 'Invalid webhook signature' });
      return;
    }

    const event = JSON.parse(req.body.toString('utf8'));

    if (event.event === 'payment.captured') {
      const payment = paymentSchema.parse(event.payload.payment.entity);

      await handleCapturedPayment({
        orderId: payment.order_id,
        paymentId: payment.id,
        amount: payment.amount,
        currency: payment.currency,
      });
    }

    res.status(200).json({ received: true });
  } catch (error) {
    next(error);
  }
}