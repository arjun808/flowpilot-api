import type { Types } from 'mongoose';
import { Schema, model } from 'mongoose';

export interface IWebsite {
  userId: Types.ObjectId;
  name: string;
  url: string;
  status: 'active' | 'paused';
  nextAuditAt: Date;
  lastQueuedAt?: Date;
  lastAuditAt: Date | null;
}

const websiteSchema = new Schema<IWebsite>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    name: { type: String, required: true, trim: true },
    url: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['active', 'paused'],
      default: 'active',
    },
    nextAuditAt: { type: Date, default: Date.now },
    lastQueuedAt: Date,
    lastAuditAt: { type: Date, default: null },
  },
  { timestamps: true },
);

websiteSchema.index({ userId: 1, url: 1 }, { unique: true });
websiteSchema.index({ status: 1, nextAuditAt: 1 });

export const WebsiteModel = model<IWebsite>('Website', websiteSchema);
