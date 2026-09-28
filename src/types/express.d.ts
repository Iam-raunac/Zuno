import { WorkspaceRole } from '../generated/prisma';

declare global {
  namespace Express {
    interface Request {
      user?: {
        userId: string;
        email: string;
      };
      workspaceAccess?: {
        membershipId: string;
        workspaceId: string;
        workspaceName: string;
        workspaceSlug: string;
        role: WorkspaceRole;
      };
    }
  }
}

export {};
