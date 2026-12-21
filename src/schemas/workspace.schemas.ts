import { z } from 'zod';

const workspaceName = z.string().trim().min(2).max(80);

export const createWorkspaceSchema = z.object({
  body: z.object({ name: workspaceName }),
});

export const workspaceParamsSchema = z.object({
  params: z.object({
    workspaceId: z.string().uuid(),
  }),
});

export const updateWorkspaceSchema = z.object({
  params: z.object({
    workspaceId: z.string().uuid(),
  }),
  body: z.object({ name: workspaceName }),
});
