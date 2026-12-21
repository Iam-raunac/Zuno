import { randomUUID } from 'node:crypto';

export function normalizeWorkspaceName(name: string) {
  return name.trim().replace(/\s+/g, ' ');
}

export function toWorkspaceSlug(name: string) {
  const base = normalizeWorkspaceName(name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);

  return base || 'workspace';
}

// Random suffix same-name workspaces ko unique rakhta hai.
export function createWorkspaceSlug(name: string) {
  return `${toWorkspaceSlug(name)}-${randomUUID().slice(0, 8)}`;
}
