import { PlanType } from '../../../types/enums';

export interface PlanConfig {
  websiteLimit: number | null;
  auditIntervalMinutes: number;
  aiEnabled: boolean;
  priority: number;
  priceInPaise: number;
}

export const PLANS: Record<PlanType, PlanConfig> = {
  [PlanType.FREE]: {
    websiteLimit: 1,
    auditIntervalMinutes: 1440,
    aiEnabled: false,
    priority: 10,
    priceInPaise: 0,
  },
  [PlanType.PRO]: {
    websiteLimit: 10,
    auditIntervalMinutes: 60,
    aiEnabled: true,
    priority: 10,
    priceInPaise: 49900,
  },
  [PlanType.BUSINESS]: {
    websiteLimit: null,
    auditIntervalMinutes: 15,
    aiEnabled: true,
    priority: 1,
    priceInPaise: 149900,
  },
};

export { PlanType };