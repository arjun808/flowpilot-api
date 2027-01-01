import type { RequestHandler } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { UnauthorizedError, BadRequestError } from '../../../errors/api-error';
import { getAudit, listAudits } from '../services/audit.service';
import { getOrGenerateRecommendations } from '../services/recommendation.service';

export const listAuditsController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.auth) throw new UnauthorizedError('Unauthorized');
    const { websiteId } = req.query;
    if (
      websiteId !== undefined &&
      (typeof websiteId !== 'string' || !isObjectIdOrHexString(websiteId))
    )
      throw new BadRequestError('Invalid website ID');
    const audits = await listAudits(req.auth.userId, websiteId);
    res.json({ success: true, data: audits });
  } catch (error) {
    next(error);
  }
};

export const getAuditController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.auth) throw new UnauthorizedError('Unauthorized');

    const { auditId } = req.params;
    if (typeof auditId !== 'string' || !isObjectIdOrHexString(auditId)) {
      throw new BadRequestError('Invalid audit ID');
    }

    const audit = await getAudit(req.auth.userId, auditId);
    res.json({ success: true, data: audit });
  } catch (error) {
    next(error);
  }
};

export const generateRecommendationsController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.auth) throw new UnauthorizedError('Unauthorized');

    const { auditId } = req.params;
    if (typeof auditId !== 'string' || !isObjectIdOrHexString(auditId)) {
      throw new BadRequestError('Invalid audit ID');
    }

    const result = await getOrGenerateRecommendations(req.auth.userId, auditId);

    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};
