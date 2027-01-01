import type { Request, Response, NextFunction } from 'express';
import { createPaymentOrder, getSubscription } from '../service/subscription.service';
import { PLANS } from '../config/plans';
import { UnauthorizedError } from '../../../errors/api-error';
import { createPaymentSchema } from '../schema/payment.schema';
import { downgradeToFree } from '../service/subscription.service';

export function getPlans(_req: Request, res: Response) {
  res.status(200).json({ success: true, data: PLANS });
}

export async function getMySubscription(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.auth) {
      throw new UnauthorizedError('Authentication required');
    }

    const subscription = await getSubscription(req.auth.userId);

    res.status(200).json({
      success: true,
      data: subscription,
    });
  } catch (error) {
    next(error);
  }
}

export async function createCheckout(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.auth) {
      throw new UnauthorizedError('Authentication required');
    }

    const { plan } = createPaymentSchema.parse(req.body);
    const order = await createPaymentOrder(req.auth.userId, plan);

    res.status(201).json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
}
export async function downgradeSubscription(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.auth) {
      throw new UnauthorizedError('Authentication required');
    }

    const subscription = await downgradeToFree(req.auth.userId);

    res.status(200).json({
      success: true,
      data: subscription,
    });
  } catch (error) {
    next(error);
  }
}