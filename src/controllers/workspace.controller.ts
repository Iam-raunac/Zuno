import { Request, Response } from 'express';

import { AppError } from '../errors/AppError';
import { prisma } from '../prisma';
import {
  createWorkspaceSlug,
  normalizeWorkspaceName,
} from '../utils/workspaceSlug';

export async function createWorkspace(req: Request, res: Response) {
  const userId = req.user!.userId;
  const name = normalizeWorkspaceName((req.body as { name: string }).name);

  // Workspace aur OWNER membership ek transaction mein create honge.
  // Ek operation fail hua to doosra bhi rollback hoga.
  const workspace = await prisma.$transaction(async (tx) => {
    const createdWorkspace = await tx.workspace.create({
      data: {
        name,
        slug: createWorkspaceSlug(name),
        createdById: userId,
      },
    });

    await tx.membership.create({
      data: {
        userId,
        workspaceId: createdWorkspace.id,
        role: 'OWNER',
      },
    });
    await tx.auditEvent.create({ data: {
      workspaceId: createdWorkspace.id,
      actorEmail: req.user!.email,
      action: 'WORKSPACE_CREATED',
      target: name,
    } });

    return createdWorkspace;
  });

  return res.status(201).json({
    workspace: { ...workspace, role: 'OWNER', memberCount: 1 },
  });
}

export async function listWorkspaces(req: Request, res: Response) {
  const memberships = await prisma.membership.findMany({
    where: { userId: req.user!.userId },
    orderBy: { createdAt: 'asc' },
    select: {
      role: true,
      createdAt: true,
      workspace: {
        select: {
          id: true,
          name: true,
          slug: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { memberships: true } },
        },
      },
    },
  });

  return res.json({
    workspaces: memberships.map(({ role, createdAt, workspace }) => ({
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      role,
      joinedAt: createdAt,
      createdAt: workspace.createdAt,
      updatedAt: workspace.updatedAt,
      memberCount: workspace._count.memberships,
    })),
  });
}

export async function getWorkspace(req: Request, res: Response) {
  const access = req.workspaceAccess;

  if (!access) {
    throw new AppError(403, 'Workspace access denied');
  }

  const memberCount = await prisma.membership.count({
    where: { workspaceId: access.workspaceId },
  });

  return res.json({
    workspace: {
      id: access.workspaceId,
      name: access.workspaceName,
      slug: access.workspaceSlug,
      role: access.role,
      memberCount,
    },
  });
}

export async function updateWorkspace(req: Request, res: Response) {
  const name = normalizeWorkspaceName((req.body as { name: string }).name);
  const workspaceId = req.workspaceAccess!.workspaceId;
  const user = req.user!;
  const workspace = await prisma.$transaction(async tx => {
    const membership = await tx.membership.findUnique({
      where: { userId_workspaceId: { userId: user.userId, workspaceId } },
    });
    if (!membership || !['ADMIN', 'OWNER'].includes(membership.role)) {
      throw new AppError(403, 'You cannot update this workspace');
    }
    const updated = await tx.workspace.update({
      where: { id: workspaceId },
      data: { name },
      select: { id: true, name: true, slug: true, createdAt: true, updatedAt: true },
    });
    await tx.auditEvent.create({ data: {
      workspaceId, actorEmail: user.email, action: 'WORKSPACE_RENAMED', target: name,
    } });
    return updated;
  }, { isolationLevel: 'Serializable' });

  return res.json({ workspace });
}

export async function listWorkspaceMembers(req: Request, res: Response) {
  const workspaceId = req.params.workspaceId as string;
  const members = await prisma.membership.findMany({
    where: { workspaceId },
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      role: true,
      createdAt: true,
      user: { select: { id: true, email: true, createdAt: true } },
    },
  });

  return res.json({
    members: members.map((membership) => ({
      membershipId: membership.id,
      role: membership.role,
      joinedAt: membership.createdAt,
      user: membership.user,
    })),
  });
}
