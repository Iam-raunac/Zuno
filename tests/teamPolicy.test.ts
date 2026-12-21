import { describe, expect, it } from 'vitest';
import { canManageRole, canChangeRole } from '../src/workspace/teamPolicy';
import { createRefreshToken } from '../src/utils/tokens';

describe('workspace management policy', () => {
  it('protects owner memberships and reserves admin management for owners', () => {
    expect(canManageRole('OWNER', 'OWNER')).toBe(false);
    expect(canManageRole('OWNER', 'ADMIN')).toBe(true);
    expect(canManageRole('ADMIN', 'ADMIN')).toBe(false);
    expect(canManageRole('ADMIN', 'MEMBER')).toBe(true);
    expect(canManageRole('VIEWER', 'MEMBER')).toBe(false);
  });
  it('rejects admin promotion by admins', () => {
    expect(canChangeRole('ADMIN', 'VIEWER', 'ADMIN')).toBe(false);
    expect(canChangeRole('OWNER', 'VIEWER', 'ADMIN')).toBe(true);
  });
  it('produces unique refresh tokens during immediate rotation', () => {
    process.env.JWT_REFRESH_SECRET = 'test-only-refresh-secret';
    expect(createRefreshToken('a', 'b')).not.toEqual(createRefreshToken('a', 'b'));
  });
});
