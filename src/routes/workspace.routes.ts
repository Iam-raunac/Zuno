import { Router } from 'express';

import {
  createWorkspace,
  getWorkspace,
  listWorkspaceMembers,
  listWorkspaces,
  updateWorkspace,
} from '../controllers/workspace.controller';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { requireWorkspaceRole } from '../middleware/workspaceAccess';
import {
  createWorkspaceSchema,
  updateWorkspaceSchema,
  workspaceParamsSchema,
} from '../schemas/workspace.schemas';
import { asyncHandler } from '../utils/asyncHandler';
import { teamRouter } from '../workspace/teamRoutes';

export const workspaceRouter = Router();

workspaceRouter.use(requireAuth);
workspaceRouter.use('/:workspaceId', teamRouter);

workspaceRouter.post('/', validate(createWorkspaceSchema), asyncHandler(createWorkspace));
workspaceRouter.get('/', asyncHandler(listWorkspaces));

workspaceRouter.get(
  '/:workspaceId',
  validate(workspaceParamsSchema),
  asyncHandler(requireWorkspaceRole('VIEWER')),
  asyncHandler(getWorkspace)
);

workspaceRouter.patch(
  '/:workspaceId',
  validate(updateWorkspaceSchema),
  asyncHandler(requireWorkspaceRole('ADMIN')),
  asyncHandler(updateWorkspace)
);

workspaceRouter.get(
  '/:workspaceId/members',
  validate(workspaceParamsSchema),
  asyncHandler(requireWorkspaceRole('VIEWER')),
  asyncHandler(listWorkspaceMembers)
);
