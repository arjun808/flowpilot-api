import { BadRequestError } from '../../../errors/api-error';
import { logger } from '../../../config/logger';
import mongoose, { Types } from 'mongoose';
import { PLANS } from '../config/plans';
import { PlanType, SubscriptionStatus } from '../../../types/enums';
import { SubscriptionModel } from '../models/subscription.model';
import { PaymentModel } from '../models/payment.model';
import { razorpay } from '../../../config/razorpay';
import { env } from '../../../config/env';
import { enforceWebsiteLimit } from '../../website/utils/enforce-website-limit';

export async function getSubscription(userId: string) {
  const subscription = await SubscriptionModel.findOneAndUpdate(
    { userId },
    {
      $setOnInsert: {
        userId,
        plan: PlanType.FREE,
        status: SubscriptionStatus.ACTIVE,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  const paidActive =
    subscription.status === SubscriptionStatus.ACTIVE &&
    subscription.currentPeriodEnd &&
    subscription.currentPeriodEnd > new Date();

  const plan = paidActive ? subscription.plan : PlanType.FREE;

  return {
    plan,
    status: subscription.status,
    currentPeriodEnd: subscription.currentPeriodEnd,
    limits: PLANS[plan],
  };
}

export async function createPaymentOrder(userId: string, plan: PlanType.PRO | PlanType.BUSINESS) {
  const amount = PLANS[plan].priceInPaise;
  const paymentId = new Types.ObjectId();

  // Allocate before contacting Razorpay so a concurrent cancellation fences this order.
  const { checkoutRevision } = await SubscriptionModel.findOneAndUpdate(
    { userId },
    { $inc: { checkoutRevision: 1 } },
    { upsert: true, new: true },
  );
  const order = await razorpay.orders.create({
    amount,
    currency: 'INR',
    receipt: paymentId.toString(),
  });

  await PaymentModel.create({
    _id: paymentId,
    checkoutRevision,
    userId,
    plan,
    amount,
    currency: 'INR',
    razorpayOrderId: order.id,
    status: 'pending',
  });

  return {
    orderId: order.id,
    amount,
    currency: 'INR',
    keyId: env.RAZORPAY_KEY_ID,
  };
}

interface PaymentEvent {
  orderId: string;
  paymentId: string;
  amount: number;
  currency: string;
}

function validateAmount(payment: { amount: number; currency: string }, data: PaymentEvent) {
  if (payment.amount !== data.amount || payment.currency !== data.currency)
    throw new BadRequestError('Payment amount or currency mismatch', 'PAYMENT_MISMATCH');
}

// A single order may have failed attempts followed by a successful retry.
export async function handleFailedPayment(data: PaymentEvent) {
  const payment = await PaymentModel.findOne({ razorpayOrderId: data.orderId });
  if (!payment) return;
  validateAmount(payment, data);
  await PaymentModel.updateOne(
    { _id: payment._id, status: { $ne: 'paid' }, lastFailedPaymentId: { $ne: data.paymentId } },
    { $set: { status: 'failed', lastFailedPaymentId: data.paymentId } },
  );
}

export async function handleCapturedPayment(data: PaymentEvent) {
  const session = await mongoose.startSession();

  try {
    const review = await session.withTransaction(async () => {
      const payment = await PaymentModel.findOne({
        razorpayOrderId: data.orderId,
      }).session(session);

      if (!payment) return;

      validateAmount(payment, data);

      if (payment.status === 'paid') return;

      payment.status = 'paid';
      payment.razorpayPaymentId = data.paymentId;
      const current = await SubscriptionModel.findOne({ userId: payment.userId }).session(session);
      // Pre-migration orders have revision zero. Never restore a cancelled or superseded plan.
      const revision = payment.checkoutRevision ?? 0;
      if (current?.appliedRevision != null && current.appliedRevision > revision) {
        payment.needsReview = true;
        await payment.save({ session });
        return true;
      }
      await payment.save({ session });

      const now = new Date();
      const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

      await SubscriptionModel.findOneAndUpdate(
        { userId: payment.userId },
        {
          $set: {
            plan: payment.plan,
            appliedRevision: revision,
            cancelledAt: null,
            status: SubscriptionStatus.ACTIVE,
            currentPeriodStart: now,
            currentPeriodEnd: expiresAt,
          },
        },
        { session, upsert: true, new: true },
      );

      await enforceWebsiteLimit(String(payment.userId), PLANS[payment.plan], session);
    });
    if (review)
      logger.warn({ orderId: data.orderId }, 'Superseded capture requires payment review');
  } finally {
    await session.endSession();
  }
}

export async function downgradeToFree(userId: string) {
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const now = new Date();

      const subscription = await SubscriptionModel.findOneAndUpdate(
        { userId },
        { $inc: { checkoutRevision: 1 } },
        { session, upsert: true, new: true },
      );
      subscription.appliedRevision = subscription.checkoutRevision;
      if (subscription.plan !== PlanType.FREE) {
        subscription.cancelledAt = now;
        subscription.currentPeriodStart = now;
      }
      subscription.plan = PlanType.FREE;
      subscription.status = SubscriptionStatus.ACTIVE;
      subscription.currentPeriodEnd = null;
      await subscription.save({ session });

      await enforceWebsiteLimit(userId, PLANS.free, session);
    });
  } finally {
    await session.endSession();
  }

  return getSubscription(userId);
}
