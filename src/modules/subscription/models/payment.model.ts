import type { Types } from 'mongoose';
import { Schema, model } from 'mongoose';
import { PlanType } from '../../../types/enums';

export interface IPayment {
  userId: Types.ObjectId;
  plan: PlanType.PRO | PlanType.BUSINESS;
  amount: number;
  currency: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  checkoutRevision?: number;
  lastFailedPaymentId?: string;
  needsReview?: boolean;
  status: 'pending' | 'paid' | 'failed';
}

const paymentSchema = new Schema<IPayment>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    plan: {
      type: String,
      enum: [PlanType.PRO, PlanType.BUSINESS],
      required: true,
    },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'INR' },
    razorpayOrderId: {
      type: String,
      required: true,
      unique: true,
    },
    razorpayPaymentId: {
      type: String,
      unique: true,
      sparse: true,
    },
    checkoutRevision: Number,
    lastFailedPaymentId: String,
    needsReview: Boolean,
    status: {
      type: String,
      enum: ['pending', 'paid', 'failed'],
      default: 'pending',
    },
  },
  { timestamps: true },
);

export const PaymentModel = model<IPayment>('Payment', paymentSchema);
