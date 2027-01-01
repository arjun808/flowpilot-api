import { userLimiter } from '../../../middlewares/rate-limiter';
import { Router } from 'express';
import { authenticate } from '../../../middlewares/authenticate';
import { listAuditsController, getAuditController } from '../controller/audit.controller';
import { generateRecommendationsController } from '../controller/audit.controller';

const router = Router();
router.use(authenticate);
router.get('/', listAuditsController);
router.get('/:auditId', getAuditController);

router.post('/:auditId/recommendations', userLimiter(5), generateRecommendationsController);

export default router;
