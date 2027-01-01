import mongoose, { Types } from 'mongoose';
import { PLANS } from '../config/plans';
import { PlanType, SubscriptionStatus } from '../../../types/enums';
import { SubscriptionModel } from '../models/subscription.model';
import { PaymentModel } from '../models/payment.model';
import { razorpay } from '../../../config/razorpay';
import { env } from '../../../config/env';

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
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const expired = subscription.currentPeriodEnd !== null &&
    subscription.currentPeriodEnd <= new Date();

  const plan = subscription.status === SubscriptionStatus.ACTIVE && !expired
    ? subscription.plan
    : PlanType.FREE;

  return {
    plan,
    status: subscription.status,
    currentPeriodEnd: subscription.currentPeriodEnd,
    limits: PLANS[plan],
  };
}

export async function createPaymentOrder(
  userId: string,
  plan: PlanType.PRO | PlanType.BUSINESS
) {
  const amount = PLANS[plan].priceInPaise;
  const paymentId = new Types.ObjectId();

  const order = await razorpay.orders.create({
    amount,
    currency: 'INR',
    receipt: paymentId.toString(),
  });

  await PaymentModel.create({
    _id: paymentId,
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

export async function handleCapturedPayment(data: {
  orderId: string;
  paymentId: string;
  amount: number;
  currency: string;
}) {
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const payment = await PaymentModel.findOne({
        razorpayOrderId: data.orderId,
      }).session(session);

      // Ignore payments belonging to other integrations.
      if (!payment) return;

      if (payment.amount !== data.amount ||
          payment.currency !== data.currency) {
        throw new Error('Payment amount or currency mismatch');
      }

      // Idempotency: repeated webhook must not extend access.
      if (payment.status === 'paid') return;

      payment.status = 'paid';
      payment.razorpayPaymentId = data.paymentId;
      await payment.save({ session });

      const now = new Date();
      const expiresAt = new Date(
        now.getTime() + 30 * 24 * 60 * 60 * 1000
      );

      await SubscriptionModel.findOneAndUpdate(
        { userId: payment.userId },
        {
          $set: {
            plan: payment.plan,
            status: SubscriptionStatus.ACTIVE,
            currentPeriodStart: now,
            currentPeriodEnd: expiresAt,
          },
        },
        { session, upsert: true, new: true }
      );
    });
  } finally {
    await session.endSession();
  }
}
export async function downgradeToFree(userId: string) {
  await SubscriptionModel.findOneAndUpdate(
    { userId },
    {
      $set: {
        plan: PlanType.FREE,
        status: SubscriptionStatus.ACTIVE,
        currentPeriodStart: new Date(),
        currentPeriodEnd: null,
      },
    },
    { upsert: true, new: true }
  );

  return getSubscription(userId);
}