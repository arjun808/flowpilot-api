import { withPlan, checkCapacity } from '../utils/enforce-website-limit';
import { WebsiteModel } from '../models/website.model';
import type { CreateWebsiteInput } from '../schemas/website.schema';
import { getSubscription } from '../../subscription/service/subscription.service';
import { BadRequestError, ConflictError, NotFoundError } from '../../../errors/api-error';
import { safeFetch } from '../utils/safe-fatch';

export async function createWebsite(userId: string, input: CreateWebsiteInput) {
  const current = await getSubscription(userId);
  const count = await WebsiteModel.countDocuments({ userId, status: 'active' });

  if (current.limits.websiteLimit !== null && count >= current.limits.websiteLimit) {
    throw new ConflictError('Website limit reached. Upgrade your plan.');
  }

  try {
    const response = await safeFetch(input.url);

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error('Website unavailable');
    }
  } catch {
    throw new BadRequestError('Website URL is unsafe or unreachable');
  }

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
