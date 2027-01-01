import type { Types } from 'mongoose';
import { Schema, model } from 'mongoose';

export interface IAudit {
  websiteId: Types.ObjectId;
  userId: Types.ObjectId;
  status: 'pending' | 'running' | 'completed' | 'failed';
  scheduledAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  nextAttemptAt: Date;
  leaseExpiresAt: Date | null;
  attempts: number;
  priority: number;
  score: number | null;
  report: Record<string, unknown> | null;
  error: string | null;
  triggerRunId?: string;
  aiStatus?: 'pending' | 'completed' | 'failed' | 'skipped';
  aiRecommendations?: Record<string, unknown> | null;
  aiLeaseExpiresAt?: Date | null;
  aiRunId?: string | null;
}

const auditSchema = new Schema<IAudit>(
  {
    websiteId: {
      type: Schema.Types.ObjectId,
      ref: 'Website',
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    aiStatus: { type: String, enum: ['pending', 'completed', 'failed', 'skipped'] },
    aiRecommendations: { type: Schema.Types.Mixed, default: null },
    aiLeaseExpiresAt: { type: Date, default: null },
    aiRunId: { type: String, default: null },
    status: {
      type: String,
      enum: ['pending', 'running', 'completed', 'failed'],
      default: 'pending',
    },
    triggerRunId: { type: String },
    scheduledAt: { type: Date, required: true },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    nextAttemptAt: { type: Date, default: Date.now },
    leaseExpiresAt: { type: Date, default: null },
    attempts: { type: Number, default: 0 },
    priority: { type: Number, default: 10 },
    score: { type: Number, min: 0, max: 100, default: null },
    report: { type: Schema.Types.Mixed, default: null },
    error: { type: String, default: null },
  },
  { timestamps: true },
);

auditSchema.index(
  { websiteId: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['pending', 'running'] } } },
);
auditSchema.index({ websiteId: 1, scheduledAt: 1 }, { unique: true });
auditSchema.index({ status: 1, priority: 1, nextAttemptAt: 1 });
auditSchema.index({ status: 1, leaseExpiresAt: 1 });
auditSchema.index(
  { aiStatus: 1, nextAttemptAt: 1 },
  { partialFilterExpression: { aiStatus: 'pending' } },
);
auditSchema.index({ userId: 1, createdAt: -1 });

export const AuditModel = model<IAudit>('Audit', auditSchema);
