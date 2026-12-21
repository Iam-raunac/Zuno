import { NextFunction, Request, Response } from 'express';
import { WorkspaceRole } from '../generated/prisma';

import { prisma } from '../prisma';

const roleRank: Record<WorkspaceRole, number> = {
  VIEWER: 1,
  MEMBER: 2,
  ADMIN: 3,
  OWNER: 4,
};

export function hasRequiredRole(
  actualRole: WorkspaceRole,
  minimumRole: WorkspaceRole
) {
  return roleRank[actualRole] >= roleRank[minimumRole];
}

// Membership check har workspace route par repeat na ho, isliye reusable middleware.
export function requireWorkspaceRole(minimumRole: WorkspaceRole) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?.userId;
    // Zod route validation ke baad workspaceId guaranteed string UUID hai.
    const workspaceId = req.params.workspaceId as string;

    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const membership = await prisma.membership.findUnique({
      where: {
        userId_workspaceId: { userId, workspaceId },
      },
    });

    if (!membership) {
      return res.status(403).json({ error: 'Workspace access denied' });
    }

    if (!hasRequiredRole(membership.role, minimumRole)) {
      return res.status(403).json({
        error: `${minimumRole} role or higher is required`,
      });
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, slug: true },
    });

    if (!workspace) {
      return res.status(403).json({ error: 'Workspace access denied' });
    }

    req.workspaceAccess = {
      membershipId: membership.id,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspaceSlug: workspace.slug,
      role: membership.role,
    };

    next();
  };
}
