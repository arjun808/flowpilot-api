import { Schema, model, type Types } from 'mongoose';
import { PlanType, SubscriptionStatus } from '../../../types/enums';

export interface ISubscription {
  userId: Types.ObjectId;
  websiteRevision: number;
  checkoutRevision: number;
  appliedRevision?: number;
  cancelledAt?: Date | null;
  plan: PlanType;
  status: SubscriptionStatus;
  currentPeriodStart: Date;
  currentPeriodEnd: Date | null;
}

const subscriptionSchema = new Schema<ISubscription>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    checkoutRevision: { type: Number, default: 0 },
    appliedRevision: Number,
    cancelledAt: Date,
    websiteRevision: { type: Number, default: 0 },
    plan: {
      type: String,
      enum: Object.values(PlanType),
      default: PlanType.FREE,
    },
    status: {
      type: String,
      enum: Object.values(SubscriptionStatus),
      default: SubscriptionStatus.ACTIVE,
    },
    currentPeriodStart: {
      type: Date,
      default: Date.now,
    },
    currentPeriodEnd: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

export const SubscriptionModel = model<ISubscription>('Subscription', subscriptionSchema);
