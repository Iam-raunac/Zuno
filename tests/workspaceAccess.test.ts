import { describe, expect, it } from 'vitest';

import { hasRequiredRole } from '../src/middleware/workspaceAccess';

describe('workspace role hierarchy', () => {
  it('allows a higher role to perform lower-role actions', () => {
    expect(hasRequiredRole('OWNER', 'ADMIN')).toBe(true);
    expect(hasRequiredRole('ADMIN', 'MEMBER')).toBe(true);
    expect(hasRequiredRole('MEMBER', 'VIEWER')).toBe(true);
  });

  it('allows a role to perform actions at its own level', () => {
    expect(hasRequiredRole('VIEWER', 'VIEWER')).toBe(true);
    expect(hasRequiredRole('ADMIN', 'ADMIN')).toBe(true);
  });

  it('blocks a lower role from privileged actions', () => {
    expect(hasRequiredRole('VIEWER', 'MEMBER')).toBe(false);
    expect(hasRequiredRole('MEMBER', 'ADMIN')).toBe(false);
    expect(hasRequiredRole('ADMIN', 'OWNER')).toBe(false);
  });
});
