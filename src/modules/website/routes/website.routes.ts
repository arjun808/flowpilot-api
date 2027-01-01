import { editWebsiteSchema } from '../schemas/website.schema';
import { z } from 'zod';
import { userLimiter } from '../../../middlewares/rate-limiter';
import { UnauthorizedError } from '../../../errors/api-error';
import { changeWebsite, editWebsite } from '../service/website.service';
import { queueAudit, dispatchAudit } from '../../audit/services/audit-scheduler';
import { Router } from 'express';
import { authenticate } from '../../../middlewares/authenticate';
import { createWebsiteController, listWebsitesController } from '../controller/website.controller';

const router = Router();

router.use(authenticate);
router.post('/', createWebsiteController);
router.get('/', listWebsitesController);

const id = z.string().regex(/^[a-f0-9]{24}$/i);

router.patch('/:websiteId', async (req, res, next) => {
  try {
    if (!req.auth) throw new UnauthorizedError();
    const data = await editWebsite(
      req.auth.userId,
      id.parse(req.params.websiteId),
      editWebsiteSchema.parse(req.body),
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});
const statusSchema = z.object({ status: z.enum(['active', 'paused']) }).strict();
router.patch('/:websiteId/status', async (req, res, next) => {
  try {
    if (!req.auth) throw new UnauthorizedError();
    const data = await changeWebsite(
      req.auth.userId,
      id.parse(req.params.websiteId),
      statusSchema.parse(req.body).status,
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});
router.delete('/:websiteId', async (req, res, next) => {
  try {
    if (!req.auth) throw new UnauthorizedError();
    await changeWebsite(req.auth.userId, id.parse(req.params.websiteId), 'delete');
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});
router.post('/:websiteId/audits', userLimiter(10), async (req, res, next) => {
  try {
    if (!req.auth) throw new UnauthorizedError();
    const audit = await queueAudit(req.auth.userId, id.parse(req.params.websiteId));
    const auditId = String(audit._id);
    await dispatchAudit(auditId, audit.priority);
    res.status(202).json({ success: true, data: { auditId } });
  } catch (error) {
    next(error);
  }
});
export default router;
