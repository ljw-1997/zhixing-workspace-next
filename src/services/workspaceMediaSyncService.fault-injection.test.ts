import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSignedInUser: vi.fn(),
  getLocalMediaStore: vi.fn(),
  uploadPrivateMediaObject: vi.fn(),
}));

vi.mock('./supabaseWorkspaceService', () => ({
  getSignedInUser: mocks.getSignedInUser,
}));
vi.mock('../infrastructure/media/legacyMediaStore', () => ({
  getLocalMediaStore: mocks.getLocalMediaStore,
}));
vi.mock('../infrastructure/supabase/mediaStorage', () => ({
  uploadPrivateMediaObject: mocks.uploadPrivateMediaObject,
}));

import { defaultWorkspace } from '../domain/workspace/workspace-normalizer.mjs';
import {
  buildPrivateMediaObjectPath,
  createPrivateMediaReference,
} from '../domain/media/private-media-utils.mjs';
import { readMediaReconciliationQueue } from '../domain/media/media-reconciliation-queue.mjs';
import { prepareWorkspaceMediaForCloud } from './workspaceMediaSyncService';

const OWNER = '3b241101-e2bb-4255-8caf-4136c566a962';
const OTHER_OWNER = '5b241101-e2bb-4255-8caf-4136c566a964';
const MEDIA_IDS = [
  '4b241101-e2bb-4255-8caf-4136c566a963',
  '6b241101-e2bb-4255-8caf-4136c566a964',
  '7b241101-e2bb-4255-8caf-4136c566a965',
];

function localReference(id: string) {
  return 'indexeddb-media://' + id;
}

function createWorkspace(references: string[]) {
  const workspace = defaultWorkspace();
  workspace.notes = [{
    id: 'note-1',
    title: 'Fault injection fixture',
    category: 'test',
    content: references.map((reference) => '<img src="' + reference + '">').join(''),
  }];
  return workspace;
}

function configureLocalStore(references: string[]) {
  const records = references.map((reference, index) => ({
    reference,
    name: 'attachment-' + index + '.png',
    type: 'image/png',
    size: 4,
  }));
  const store = {
    list: vi.fn().mockResolvedValue(records),
    getBlob: vi.fn().mockImplementation(async () =>
      new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' })),
  };
  mocks.getLocalMediaStore.mockReturnValue(store);
  return store;
}

function uploadedResult(blob: Blob, options: {
  ownerId: string;
  stableObjectId: string;
  name: string;
  mime: string;
}) {
  const path = buildPrivateMediaObjectPath(
    options.ownerId,
    options.stableObjectId,
    options.mime,
    options.name,
  );
  const objectName = path.slice(path.lastIndexOf('/') + 1);
  return {
    reference: createPrivateMediaReference(options.ownerId, objectName),
    ownerId: options.ownerId,
    path,
    name: options.name,
    mime: options.mime,
    size: blob.size,
    newlyCreated: true,
  };
}

describe('workspace media preparation fault injection', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    mocks.getSignedInUser.mockResolvedValue({ id: OWNER });
    mocks.uploadPrivateMediaObject.mockImplementation(async (blob: Blob, options: {
      ownerId: string;
      stableObjectId: string;
      name: string;
      mime: string;
    }) => uploadedResult(blob, options));
  });

  it('retains the IndexedDB UUID as the deterministic cloud object ID on retry', async () => {
    const reference = localReference(MEDIA_IDS[0]);
    configureLocalStore([reference]);

    const prepared = await prepareWorkspaceMediaForCloud(createWorkspace([reference]));

    expect(mocks.uploadPrivateMediaObject).toHaveBeenCalledOnce();
    expect(mocks.uploadPrivateMediaObject.mock.calls[0][1].stableObjectId).toBe(MEDIA_IDS[0]);
    expect(prepared.changed).toBe(true);
    expect(prepared.state.notes[0].content).toContain(
      'supabase-storage://knowledge-media/' + OWNER + '/' + MEDIA_IDS[0] + '.png',
    );
    expect(readMediaReconciliationQueue(window.localStorage, OWNER)).toHaveLength(1);
  });

  it('persists the reconciliation candidate before upload and keeps it after a lost response', async () => {
    const reference = localReference(MEDIA_IDS[0]);
    configureLocalStore([reference]);
    mocks.uploadPrivateMediaObject.mockImplementation(async () => {
      const queued = readMediaReconciliationQueue(window.localStorage, OWNER);
      expect(queued).toHaveLength(1);
      expect(queued[0].reference).toContain('/' + MEDIA_IDS[0] + '.png');
      throw new Error('simulated transport failure');
    });

    await expect(prepareWorkspaceMediaForCloud(createWorkspace([reference])))
      .rejects.toThrow('simulated transport failure');

    expect(readMediaReconciliationQueue(window.localStorage, OWNER)).toHaveLength(1);
  });

  it('retains an orphan candidate when the local IndexedDB blob disappears after metadata scan', async () => {
    const reference = localReference(MEDIA_IDS[0]);
    const store = configureLocalStore([reference]);
    store.getBlob.mockRejectedValue(new Error('simulated IndexedDB record removed'));

    await expect(prepareWorkspaceMediaForCloud(createWorkspace([reference])))
      .rejects.toThrow('simulated IndexedDB record removed');

    expect(mocks.uploadPrivateMediaObject).not.toHaveBeenCalled();
    expect(readMediaReconciliationQueue(window.localStorage, OWNER)).toHaveLength(1);
  });

  it('rejects a foreign-owner cloud reference without reading or uploading local files', async () => {
    const foreign = createPrivateMediaReference(OTHER_OWNER, MEDIA_IDS[0] + '.png');

    await expect(prepareWorkspaceMediaForCloud(createWorkspace([foreign])))
      .rejects.toThrow('其他 Supabase 账号');

    expect(mocks.getLocalMediaStore).not.toHaveBeenCalled();
    expect(mocks.uploadPrivateMediaObject).not.toHaveBeenCalled();
  });

  it('limits parallel object transfers to two while preparing a multi-attachment workspace', async () => {
    const references = MEDIA_IDS.map(localReference);
    configureLocalStore(references);
    let active = 0;
    let maximum = 0;
    mocks.uploadPrivateMediaObject.mockImplementation(async (blob: Blob, options: {
      ownerId: string;
      stableObjectId: string;
      name: string;
      mime: string;
    }) => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return uploadedResult(blob, options);
    });

    const prepared = await prepareWorkspaceMediaForCloud(createWorkspace(references));

    expect(prepared.mediaStats.uploadedObjects).toBe(3);
    expect(maximum).toBe(2);
  });
});
