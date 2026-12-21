import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors/AppError';
import type { Prisma } from '../generated/prisma';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { requireWorkspaceRole } from '../middleware/workspaceAccess';
import { prisma } from '../prisma';
import { asyncHandler } from '../utils/asyncHandler';
import { hashToken } from '../utils/tokens';
import { assignableRoles, canChangeRole, canManageRole } from './teamPolicy';

const uuid = z.string().uuid();
const role = z.enum(assignableRoles);
const workspace = z.object({ workspaceId: uuid });
const member = workspace.extend({ membershipId: uuid });
const invitation = workspace.extend({ invitationId: uuid });
const access = asyncHandler(requireWorkspaceRole('ADMIN'));
const inviteFields = {
  id: true, email: true, role: true, createdAt: true,
  expiresAt: true, acceptedAt: true, revokedAt: true,
} as const;
const txn = { isolationLevel: 'Serializable' } as const;

async function manager(tx: Prisma.TransactionClient, userId: string, workspaceId: string) {
  const row = await tx.membership.findUnique({ where: { userId_workspaceId: { userId, workspaceId } } });
  if (!row || (row.role !== 'OWNER' && row.role !== 'ADMIN')) {
    throw new AppError(403, 'You cannot manage this workspace');
  }
  return row;
}

export const teamRouter = Router({ mergeParams: true });

teamRouter.get('/invitations', validate(z.object({ params: workspace })), access, asyncHandler(async (req, res) => {
  const invitations = await prisma.invitation.findMany({
    where: { workspaceId: req.workspaceAccess!.workspaceId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100, select: inviteFields,
  });
  res.json({ invitations });
}));

teamRouter.post('/invitations', validate(z.object({
  params: workspace,
  body: z.object({ email: z.string().trim().email().max(254).transform(s => s.toLowerCase()), role }),
})), access, asyncHandler(async (req, res) => {
  const user = req.user!;
  const workspaceId = req.workspaceAccess!.workspaceId;
  const { email, role: requestedRole } = req.body as { email: string; role: z.infer<typeof role> };
  const token = randomBytes(32).toString('base64url');
  const record = await prisma.$transaction(async tx => {
    const actor = await manager(tx, user.userId, workspaceId);
    if (!canManageRole(actor.role, requestedRole)) throw new AppError(403, 'You cannot invite that role');
    const existing = await tx.membership.findFirst({ where: { workspaceId, user: { email: { equals: email, mode: 'insensitive' } } } });
    if (existing) throw new AppError(409, 'This person is already a member');
    const now = new Date();
    const pending = await tx.invitation.findFirst({ where: { workspaceId, email, expiresAt: { gt: now }, acceptedAt: null, revokedAt: null } });
    if (pending) throw new AppError(409, 'An active invitation already exists');
    const created = await tx.invitation.create({
      data: { workspaceId, email, role: requestedRole, tokenHash: hashToken(token), expiresAt: new Date(now.getTime() + 48 * 3600000) },
      select: inviteFields,
    });
    await tx.auditEvent.create({ data: { workspaceId, actorEmail: user.email, action: 'INVITE_CREATED', target: email } });
    return created;
  }, txn);
  res.set('Cache-Control', 'no-store').status(201).json({ invitation: record, token });
}));

teamRouter.delete('/invitations/:invitationId', validate(z.object({ params: invitation })), access, asyncHandler(async (req, res) => {
  const user = req.user!;
  const workspaceId = req.workspaceAccess!.workspaceId;
  await prisma.$transaction(async tx => {
    const actor = await manager(tx, user.userId, workspaceId);
    const item = await tx.invitation.findFirst({ where: { id: req.params.invitationId as string, workspaceId, revokedAt: null, acceptedAt: null } });
    if (!item) throw new AppError(404, 'Active invitation not found');
    if (!canManageRole(actor.role, item.role)) throw new AppError(403, 'You cannot revoke that invitation');
    await tx.invitation.update({ where: { id: item.id }, data: { revokedAt: new Date() } });
    await tx.auditEvent.create({ data: { workspaceId, actorEmail: user.email, action: 'INVITE_REVOKED', target: item.email } });
  }, txn);
  res.sendStatus(204);
}));

function manageMember(remove: boolean) {
  return asyncHandler(async (req, res) => {
    const user = req.user!;
    const workspaceId = req.workspaceAccess!.workspaceId;
    const nextRole = req.body?.role as z.infer<typeof role>;
    await prisma.$transaction(async tx => {
      const actor = await manager(tx, user.userId, workspaceId);
      const target = await tx.membership.findFirst({
        where: { id: req.params.membershipId as string, workspaceId },
        include: { user: { select: { email: true } } },
      });
      if (!target) throw new AppError(404, 'Member not found');
      if (target.userId === user.userId || !(remove
        ? canManageRole(actor.role, target.role)
        : canChangeRole(actor.role, target.role, nextRole))) {
        throw new AppError(403, 'You cannot change this membership');
      }
      if (!remove && target.role === nextRole) return;
      if (remove) await tx.membership.delete({ where: { id: target.id } });
      else await tx.membership.update({ where: { id: target.id }, data: { role: nextRole } });
      await tx.auditEvent.create({ data: {
        workspaceId, actorEmail: user.email, action: remove ? 'MEMBER_REMOVED' : 'ROLE_CHANGED',
        target: remove ? target.user.email : `${target.user.email}: ${target.role} → ${nextRole}`,
      } });
    }, txn);
    res.sendStatus(204);
  });
}

teamRouter.patch('/members/:membershipId', validate(z.object({ params: member, body: z.object({ role }) })), access, manageMember(false));
teamRouter.delete('/members/:membershipId', validate(z.object({ params: member })), access, manageMember(true));
teamRouter.get('/activity', validate(z.object({ params: workspace })), access, asyncHandler(async (req, res) => {
  const events = await prisma.auditEvent.findMany({
    where: { workspaceId: req.workspaceAccess!.workspaceId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100,
  });
  res.json({ events });
}));

export const acceptInviteRouter = Router();
acceptInviteRouter.post('/invitations/accept', requireAuth, validate(z.object({
  body: z.object({ token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/) }),
})), asyncHandler(async (req, res) => {
  const user = req.user!;
  const result = await prisma.$transaction(async tx => {
    const item = await tx.invitation.findUnique({ where: { tokenHash: hashToken(req.body.token) } });
    const now = new Date();
    if (!item || item.acceptedAt || item.revokedAt || item.expiresAt <= now) throw new AppError(404, 'Invitation is invalid or no longer active');
    if (item.email !== user.email.toLowerCase()) throw new AppError(403, 'Sign in with the email address that was invited');
    await tx.membership.create({ data: { userId: user.userId, workspaceId: item.workspaceId, role: item.role } });
    await tx.invitation.update({ where: { id: item.id }, data: { acceptedAt: now } });
    await tx.auditEvent.create({ data: { workspaceId: item.workspaceId, actorEmail: user.email, action: 'INVITE_ACCEPTED', target: item.email } });
    return { workspaceId: item.workspaceId };
  }, txn);
  res.status(201).json(result);
}));
