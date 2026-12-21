import type { WorkspaceRole } from '../generated/prisma';

export const assignableRoles = ['ADMIN', 'MEMBER', 'VIEWER'] as const;
type AssignableRole = (typeof assignableRoles)[number];

// Only owners manage admins. Nobody can assign, demote or remove an owner.
export function canManageRole(actor: WorkspaceRole, target: WorkspaceRole) {
  return target !== 'OWNER' && (
    actor === 'OWNER' || (actor === 'ADMIN' && target !== 'ADMIN')
  );
}

export function canChangeRole(actor: WorkspaceRole, current: WorkspaceRole, next: AssignableRole) {
  return canManageRole(actor, current) && canManageRole(actor, next);
}
