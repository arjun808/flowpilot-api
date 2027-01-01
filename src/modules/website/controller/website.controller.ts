import type { RequestHandler } from 'express';
import { createWebsiteSchema } from '../schemas/website.schema';
import { createWebsite, listWebsites } from '../service/website.service';
import { UnauthorizedError } from '../../../errors/api-error';

export const createWebsiteController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.auth) throw new UnauthorizedError('Unauthorized');

    const input = createWebsiteSchema.parse(req.body);
    const website = await createWebsite(req.auth.userId, input);

    res.status(201).json({ success: true, data: website });
  } catch (error) {
    next(error);
  }
};

export const listWebsitesController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.auth) throw new UnauthorizedError('Unauthorized');

    const websites = await listWebsites(req.auth.userId);

    res.status(200).json({ success: true, data: websites });
  } catch (error) {
    next(error);
  }
};
