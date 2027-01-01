import { z } from 'zod';
import { PlanType } from '../../../types/enums';

export const createPaymentSchema = z.object({
  plan: z.enum([PlanType.PRO, PlanType.BUSINESS]),
});