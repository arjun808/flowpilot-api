import { AuditModel } from '../../audit/models/audit.models';
import { withPlan, checkCapacity } from '../utils/enforce-website-limit';
import { WebsiteModel } from '../models/website.model';
import type { CreateWebsiteInput, EditWebsiteInput } from '../schemas/website.schema';
import { getSubscription } from '../../subscription/service/subscription.service';
import { BadRequestError, ConflictError, NotFoundError } from '../../../errors/api-error';
import { safeFetch } from '../utils/safe-fatch';

async function checkReachable(url: string) {
  try {
    const response = await safeFetch(url);

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error('Website unavailable');
    }
  } catch {
    throw new BadRequestError('Website URL is unsafe or unreachable');
  }
}

export async function createWebsite(userId: string, input: CreateWebsiteInput) {
  const current = await getSubscription(userId);
  const count = await WebsiteModel.countDocuments({ userId, status: 'active' });

  if (current.limits.websiteLimit !== null && count >= current.limits.websiteLimit) {
    throw new ConflictError('Website limit reached. Upgrade your plan.');
  }

  await checkReachable(input.url);

  return withPlan(userId, async (session, limits) => {
    await checkCapacity(userId, limits, session);
    const website = new WebsiteModel({
      userId,
      name: input.name,
      url: input.url,
      status: 'active',
      nextAuditAt: new Date(),
    });

    return website.save({ session });
  });
}
export function changeWebsite(
  userId: string,
  websiteId: string,
  status: 'active' | 'paused' | 'delete',
) {
  return withPlan(userId, async (session, limits) => {
    const site = await WebsiteModel.findOne({ _id: websiteId, userId }).session(session);
    if (!site) throw new NotFoundError('Website not found');
    if (status === 'delete') {
      await site.deleteOne({ session });
      return null;
    }
    if (status === 'active' && site.status !== 'active')
      await checkCapacity(userId, limits, session);
    site.status = status;
    return site.save({ session });
  });
}

export async function listWebsites(userId: string) {
  return WebsiteModel.find({ userId }).sort({ createdAt: -1 }).lean();
}

export async function editWebsite(userId: string, websiteId: string, input: EditWebsiteInput) {
  const filter = { _id: websiteId, userId };
  const original = await WebsiteModel.findOne(filter).select('name url').lean();
  if (!original) throw new NotFoundError('Website not found');
  // Keep network I/O outside the transaction and never probe for another owner.
  if (input.url !== undefined && input.url !== original.url) await checkReachable(input.url);
  return withPlan(userId, async (session) => {
    const site = await WebsiteModel.findOne(filter).session(session);
    if (!site) throw new NotFoundError('Website not found');
    if (
      (input.url !== undefined && site.url !== original.url) ||
      (input.name !== undefined && site.name !== original.name)
    ) {
      throw new ConflictError('Website changed during editing. Refresh and try again.');
    }
    if (input.url !== undefined && input.url !== site.url) {
      // A queued worker reads its target from the site when it claims the audit.
      if (
        await AuditModel.exists({ websiteId, status: { $in: ['pending', 'running'] } }).session(
          session,
        )
      ) {
        throw new ConflictError('Wait for the current audit to finish before changing the URL.');
      }
      site.url = input.url;
    }
    if (input.name !== undefined) site.name = input.name;
    return site.save({ session });
  });
}
