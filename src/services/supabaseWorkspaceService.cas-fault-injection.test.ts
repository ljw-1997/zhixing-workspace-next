import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getSupabaseClientMock } = vi.hoisted(() => ({
  getSupabaseClientMock: vi.fn(),
}));

vi.mock('../infrastructure/supabase/client', () => ({
  getSupabaseClient: getSupabaseClientMock,
}));

import { defaultWorkspace } from '../domain/workspace/workspace-normalizer.mjs';
import { pushWorkspaceWithRevision } from './supabaseWorkspaceService';

const OWNER = '3b241101-e2bb-4255-8caf-4136c566a962';
const MEDIA_ID = '4b241101-e2bb-4255-8caf-4136c566a963';

function configureDatabase(options: {
  updateResult?: { data: unknown; error: unknown };
  remoteRow?: unknown;
} = {}) {
  const builders: Array<{
    mode: string;
    filters: Array<[string, unknown]>;
    payload?: unknown;
  }> = [];

  const client = {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: OWNER } }, error: null }),
    },
    from: vi.fn(() => {
      const state = { mode: 'read', filters: [] as Array<[string, unknown]>, payload: undefined as unknown };
      builders.push(state);
      const builder = {
        select: vi.fn(() => builder),
        update: vi.fn((payload: unknown) => {
          state.mode = 'update';
          state.payload = payload;
          return builder;
        }),
        insert: vi.fn((payload: unknown) => {
          state.mode = 'insert';
          state.payload = payload;
          return builder;
        }),
        eq: vi.fn((field: string, value: unknown) => {
          state.filters.push([field, value]);
          return builder;
        }),
        maybeSingle: vi.fn(async () => {
          if (state.mode === 'update') {
            return options.updateResult || { data: null, error: null };
          }
          if (state.mode === 'insert') {
            return options.updateResult || { data: null, error: null };
          }
          return { data: options.remoteRow || null, error: null };
        }),
      };
      return builder;
    }),
  };
  getSupabaseClientMock.mockResolvedValue(client);
  return { client, builders };
}

describe('workspace revision compare-and-swap fault injection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the latest remote snapshot on a competing revision write instead of overwriting it', async () => {
    const latest = {
      user_id: OWNER,
      state: { ...defaultWorkspace(), profileName: 'remote-writer' },
      revision: 9,
      updated_at: '2026-12-11T00:00:00.000Z',
    };
    const fake = configureDatabase({
      updateResult: { data: null, error: null },
      remoteRow: latest,
    });
    const local = { ...defaultWorkspace(), profileName: 'local-writer' };

    const result = await pushWorkspaceWithRevision(local, 8);

    expect(result.status).toBe('conflict');
    if (result.status === 'conflict') {
      expect(result.current?.revision).toBe(9);
      expect(result.current?.state.profileName).toBe('remote-writer');
    }
    expect(fake.builders).toHaveLength(2);
    expect(fake.builders[0].payload).toMatchObject({ revision: 9 });
    expect(fake.builders[0].filters).toContainEqual(['user_id', OWNER]);
    expect(fake.builders[0].filters).toContainEqual(['revision', 8]);
  });

  it('acknowledges a write only when the expected revision matched the database row', async () => {
    const saved = {
      user_id: OWNER,
      state: defaultWorkspace(),
      revision: 5,
      updated_at: '2026-12-11T00:01:00.000Z',
    };
    const fake = configureDatabase({ updateResult: { data: saved, error: null } });

    const result = await pushWorkspaceWithRevision(defaultWorkspace(), 4);

    expect(result).toEqual({
      status: 'saved',
      revision: 5,
      updatedAt: '2026-12-11T00:01:00.000Z',
    });
    expect(fake.builders).toHaveLength(1);
    expect(fake.builders[0].filters).toContainEqual(['revision', 4]);
  });

  it('rejects a workspace that still contains a local media URI before opening a database connection', async () => {
    const local = defaultWorkspace();
    local.notes = [{
      id: 'note-1',
      title: 'local attachment',
      category: 'test',
      content: '<img src="indexeddb-media://' + MEDIA_ID + '">',
    }];

    await expect(pushWorkspaceWithRevision(local, 4)).rejects.toThrow('仍包含');
    expect(getSupabaseClientMock).not.toHaveBeenCalled();
  });
});
