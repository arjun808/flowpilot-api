import { Router } from 'express';
import { register , login, refresh, getMe, logout, forgotPassword, resetPasswordController } from '../controller/auth.controller';
import { authenticate } from '../../../middlewares/authenticate';
import { passwordResetLimiter } from '../../../middlewares/rate-limiter';


const router = Router();

router.post('/register', register);
router.post('/login',login)
router.post('/refresh', refresh);
router.get('/me', authenticate, getMe);
router.post('/logout', authenticate, logout);
router.post(
  '/forgot-password',
  passwordResetLimiter,
  forgotPassword
);
router.post(
  '/reset-password',
  passwordResetLimiter,
  resetPasswordController
);
export default router;