import { Router } from 'express';

import { login, logout, me, refresh, signup } from '../controllers/auth.controller';
import { requireAuth } from '../middleware/auth';
import { authLimit } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { loginSchema, signupSchema } from '../schemas/auth.schemas';
import { asyncHandler } from '../utils/asyncHandler';

export const authRouter = Router();

authRouter.post('/signup', authLimit('signup', 10), validate(signupSchema), asyncHandler(signup));
authRouter.post('/login', authLimit('login', 20), validate(loginSchema), asyncHandler(login));
authRouter.post('/refresh', authLimit('refresh', 60), asyncHandler(refresh));
authRouter.post('/logout', asyncHandler(logout));
authRouter.get('/me', requireAuth, asyncHandler(me));
