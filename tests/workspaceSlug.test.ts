import { describe, expect, it } from 'vitest';

import {
  createWorkspaceSlug,
  normalizeWorkspaceName,
  toWorkspaceSlug,
} from '../src/utils/workspaceSlug';

describe('workspace slug utilities', () => {
  it('normalizes repeated whitespace', () => {
    expect(normalizeWorkspaceName('  Zuno   Engineering  ')).toBe(
      'Zuno Engineering'
    );
  });

  it('creates a URL-safe slug', () => {
    expect(toWorkspaceSlug('Zuno Engineering & Design')).toBe(
      'zuno-engineering-design'
    );
  });

  it('adds a unique suffix for same-name workspaces', () => {
    const first = createWorkspaceSlug('Zuno Team');
    const second = createWorkspaceSlug('Zuno Team');

    expect(first).toMatch(/^zuno-team-[a-f0-9]{8}$/);
    expect(second).not.toBe(first);
  });
});
