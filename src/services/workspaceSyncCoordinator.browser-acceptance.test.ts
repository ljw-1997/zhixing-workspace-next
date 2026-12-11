import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import { defaultWorkspace, workspaceFingerprint } from '../domain/workspace/workspace-normalizer.mjs';

const mocks = vi.hoisted(() => ({
  getSupabaseClient: vi.fn(),
  fetchRemoteWorkspace: vi.fn(),
  fetchRemoteWorkspaceRevision: vi.fn(),
  getSignedInUser: vi.fn(),
  pushWorkspaceWithRevision: vi.fn(),
  subscribeToRemoteWorkspace: vi.fn(),
}));

vi.mock('../infrastructure/supabase/client', () => ({
  getSupabaseClient: mocks.getSupabaseClient,
}));

vi.mock('./supabaseWorkspaceService', () => ({
  fetchRemoteWorkspace: mocks.fetchRemoteWorkspace,
  fetchRemoteWorkspaceRevision: mocks.fetchRemoteWorkspaceRevision,
  getSignedInUser: mocks.getSignedInUser,
  pushWorkspaceWithRevision: mocks.pushWorkspaceWithRevision,
  subscribeToRemoteWorkspace: mocks.subscribeToRemoteWorkspace,
}));

import {
  startWorkspaceSyncCoordinator,
  stopWorkspaceSyncCoordinator,
  workspaceSyncState,
} from './workspaceSyncCoordinator';

type MessageListener = (event: MessageEvent) => void;

class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  static topics = new Map<string, Set<FakeBroadcastChannel>>();

  readonly listeners = new Set<MessageListener>();
  closed = false;

  constructor(readonly name: string) {
    const topic = FakeBroadcastChannel.topics.get(name) || new Set<FakeBroadcastChannel>();
    topic.add(this);
    FakeBroadcastChannel.topics.set(name, topic);
    FakeBroadcastChannel.instances.push(this);
  }

  addEventListener(type: string, listener: MessageListener) {
    if (type === 'message') this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: MessageListener) {
    if (type === 'message') this.listeners.delete(listener);
  }

  postMessage(data: unknown) {
    const topic = FakeBroadcastChannel.topics.get(this.name);
    if (!topic) return;
    for (const peer of topic) {
      if (peer === this || peer.closed) continue;
      const event = { data } as MessageEvent;
      peer.listeners.forEach((listener) => listener(event));
    }
  }

  close() {
    this.closed = true;
    this.listeners.clear();
    FakeBroadcastChannel.topics.get(this.name)?.delete(this);
  }

  static reset() {
    FakeBroadcastChannel.instances.forEach((channel) => channel.close());
    FakeBroadcastChannel.instances = [];
    FakeBroadcastChannel.topics.clear();
  }
}

function createStore() {
  return reactive({
    workspace: defaultWorkspace(),
    initialized: true,
    markExternalWorkspaceUpdate: vi.fn(),
  });
}

async function flushMicrotasks() {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
}

let stop: (() => void) | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  FakeBroadcastChannel.reset();
  mocks.getSupabaseClient.mockResolvedValue(null);
  mocks.fetchRemoteWorkspace.mockReset();
  mocks.fetchRemoteWorkspaceRevision.mockReset();
  mocks.getSignedInUser.mockReset();
  mocks.pushWorkspaceWithRevision.mockReset();
  mocks.subscribeToRemoteWorkspace.mockReset();
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
});

afterEach(() => {
  stop?.();
  stop = null;
  stopWorkspaceSyncCoordinator();
  FakeBroadcastChannel.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('workspace sync coordinator browser-context acceptance', () => {
  it('broadcasts local edits, ignores its own echo, and freezes on a different tab snapshot', async () => {
    const store = createStore();
    stop = startWorkspaceSyncCoordinator(store);
    await flushMicrotasks();

    const appChannel = FakeBroadcastChannel.instances[0];
    expect(appChannel).toBeDefined();
    const peer = new FakeBroadcastChannel('zhixing-workspace-sync-v1');
    const outbound: unknown[] = [];
    peer.addEventListener('message', (event) => outbound.push(event.data));

    store.workspace.profileName = 'edited-in-tab-A';
    await nextTick();
    await flushMicrotasks();

    const emitted = outbound.find((value) =>
      Boolean(value && typeof value === 'object'
        && (value as { type?: string }).type === 'workspace-changed'),
    ) as { sourceId: string; fingerprint: string } | undefined;

    expect(emitted).toBeDefined();
    expect(workspaceSyncState.value.localDirty).toBe(true);

    peer.postMessage({
      type: 'workspace-changed',
      sourceId: emitted!.sourceId,
      fingerprint: 'echo-from-this-tab',
    });
    peer.postMessage({
      type: 'workspace-changed',
      sourceId: 'another-tab',
      fingerprint: workspaceFingerprint(store.workspace),
    });
    expect(store.markExternalWorkspaceUpdate).not.toHaveBeenCalled();
    expect(workspaceSyncState.value.externalChange).toBe(false);

    peer.postMessage({
      type: 'workspace-changed',
      sourceId: 'another-tab',
      fingerprint: 'different-workspace-snapshot',
    });

    expect(workspaceSyncState.value.externalChange).toBe(true);
    expect(store.markExternalWorkspaceUpdate).toHaveBeenCalledOnce();
    expect(workspaceSyncState.value.localDirty).toBe(true);
  });

  it('uses the validated legacy localStorage signal when BroadcastChannel is unavailable', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const store = createStore();
    stop = startWorkspaceSyncCoordinator(store);
    await flushMicrotasks();

    const unrelated = new StorageEvent('storage', {
      key: 'unrelated-storage-key',
      newValue: JSON.stringify(defaultWorkspace()),
    });
    window.dispatchEvent(unrelated);
    expect(store.markExternalWorkspaceUpdate).not.toHaveBeenCalled();

    const incoming = defaultWorkspace();
    incoming.profileName = 'changed-by-legacy-tab';
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'embedded-lab-workspace-v1',
      newValue: JSON.stringify(incoming),
    }));

    expect(workspaceSyncState.value.externalChange).toBe(true);
    expect(store.markExternalWorkspaceUpdate).toHaveBeenCalledOnce();
  });

  it('fails closed when another tab writes malformed legacy workspace JSON', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const store = createStore();
    stop = startWorkspaceSyncCoordinator(store);
    await flushMicrotasks();

    window.dispatchEvent(new StorageEvent('storage', {
      key: 'embedded-lab-workspace-v1',
      newValue: '{"notes":',
    }));

    expect(workspaceSyncState.value.externalChange).toBe(true);
    expect(store.markExternalWorkspaceUpdate).toHaveBeenCalledOnce();
    expect(workspaceSyncState.value.message).toContain('严格校验');
  });

  it('reconnects after the browser online event without enabling automatic workspace pushes', async () => {
    const USER_ID = '3b241101-e2bb-4255-8caf-4136c566a962';
    const authClient = {
      auth: {
        onAuthStateChange: vi.fn(() => ({
          data: { subscription: { unsubscribe: vi.fn() } },
        })),
      },
    };
    mocks.getSupabaseClient.mockResolvedValue(authClient);
    mocks.getSignedInUser.mockResolvedValue({ id: USER_ID });
    mocks.fetchRemoteWorkspace
      .mockRejectedValueOnce(new Error('simulated initial offline failure'))
      .mockResolvedValue(null);
    mocks.fetchRemoteWorkspaceRevision.mockResolvedValue(null);
    mocks.subscribeToRemoteWorkspace.mockImplementation(async (
      _onChange: unknown,
      onStatus?: (status: string) => void,
    ) => {
      onStatus?.('SUBSCRIBED');
      return async () => undefined;
    });

    const store = createStore();
    stop = startWorkspaceSyncCoordinator(store);
    await flushMicrotasks();

    expect(workspaceSyncState.value.connection).toBe('reconnecting');
    expect(mocks.fetchRemoteWorkspace).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('online'));
    await flushMicrotasks();

    expect(mocks.subscribeToRemoteWorkspace).toHaveBeenCalledOnce();
    expect(workspaceSyncState.value.connection).toBe('connected');
    expect(mocks.pushWorkspaceWithRevision).not.toHaveBeenCalled();
    expect(store.workspace.profileName).toBe('朋友');
  });

  it('closes the tab channel and removes listeners when the coordinator stops', async () => {
    const store = createStore();
    stop = startWorkspaceSyncCoordinator(store);
    await flushMicrotasks();
    const appChannel = FakeBroadcastChannel.instances[0];
    const peer = new FakeBroadcastChannel('zhixing-workspace-sync-v1');

    stop();
    stop = null;

    expect(appChannel.closed).toBe(true);
    peer.postMessage({
      type: 'workspace-changed',
      sourceId: 'after-stop',
      fingerprint: 'different-snapshot',
    });
    expect(store.markExternalWorkspaceUpdate).not.toHaveBeenCalled();
    expect(workspaceSyncState.value.connection).toBe('starting');
  });
});
