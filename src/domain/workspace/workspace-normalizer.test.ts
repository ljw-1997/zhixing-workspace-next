import { describe, expect, it } from 'vitest';
import {
  defaultWorkspace,
  normalizeWorkspace,
  workspaceFingerprint,
} from './workspace-normalizer.mjs';

describe('workspace v5 domain contract', () => {
  it('normalizes the canonical schema without changing valid default state', () => {
    const state = defaultWorkspace();
    expect(normalizeWorkspace(state)).toEqual(state);
  });

  it('uses deterministic fingerprints for key-order independent JSON objects', () => {
    expect(workspaceFingerprint({ a: 1, b: { y: 2, x: 3 } }))
      .toBe(workspaceFingerprint({ b: { x: 3, y: 2 }, a: 1 }));
  });
});
