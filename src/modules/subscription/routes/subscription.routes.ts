import { Router } from 'express';
import { authenticate } from '../../../middlewares/authenticate';
import {
  getPlans,
  getMySubscription,
  createCheckout,
  downgradeSubscription,
} from '../controller/subscription.controller';

const router = Router();

router.get('/plans', getPlans);
router.get('/me', authenticate, getMySubscription);
router.post('/checkout', authenticate, createCheckout);
router.post('/downgrade', authenticate, downgradeSubscription);

export default router;