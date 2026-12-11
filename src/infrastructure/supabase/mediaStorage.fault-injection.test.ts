import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';

const { getSupabaseClientMock } = vi.hoisted(() => ({
  getSupabaseClientMock: vi.fn(),
}));

vi.mock('./client', () => ({
  getSupabaseClient: getSupabaseClientMock,
}));

import { uploadPrivateMediaObject } from './mediaStorage';

const OWNER = '3b241101-e2bb-4255-8caf-4136c566a962';
const OTHER_OWNER = '5b241101-e2bb-4255-8caf-4136c566a964';
const OBJECT_ID = '4b241101-e2bb-4255-8caf-4136c566a963';

function configureClient(options: {
  userId?: string;
  upload?: ReturnType<typeof vi.fn>;
  list?: ReturnType<typeof vi.fn>;
  download?: ReturnType<typeof vi.fn>;
} = {}) {
  const upload = options.upload || vi.fn().mockResolvedValue({ data: { path: 'ignored' }, error: null });
  const list = options.list || vi.fn().mockResolvedValue({ data: [], error: null });
  const download = options.download || vi.fn().mockResolvedValue({ data: null, error: null });
  const from = vi.fn(() => ({ upload, list, download }));
  const client = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: options.userId || OWNER } },
        error: null,
      }),
    },
    storage: { from },
  };
  getSupabaseClientMock.mockResolvedValue(client);
  return { client, upload, list, download, from };
}

function sourceBlob(bytes = [1, 2, 3, 4]) {
  return new Blob([new Uint8Array(bytes)], { type: 'image/png' });
}

describe('private media Storage fault injection', () => {
  beforeEach(() => {
    vi.stubGlobal('Blob', NodeBlob);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses a stable object path and never enables Storage upsert', async () => {
    const fake = configureClient();
    const result = await uploadPrivateMediaObject(sourceBlob(), {
      ownerId: OWNER,
      stableObjectId: OBJECT_ID,
      name: 'cover.png',
      mime: 'image/png',
    });

    expect(result.newlyCreated).toBe(true);
    expect(result.ownerId).toBe(OWNER);
    expect(result.path).toBe(OWNER + '/' + OBJECT_ID + '.png');
    expect(fake.upload).toHaveBeenCalledOnce();
    expect(fake.upload.mock.calls[0][2]).toMatchObject({
      upsert: false,
      contentType: 'image/png',
    });
  });

  it('recovers an upload whose successful response was lost by downloading and comparing exact bytes', async () => {
    const objects = new Map<string, Blob>();
    const upload = vi.fn(async (path: string, blob: Blob) => {
      objects.set(path, new Blob([await blob.arrayBuffer()], { type: blob.type }));
      throw new Error('simulated network response loss after server acceptance');
    });
    const list = vi.fn(async (_folder: string, options: { search: string }) => ({
      data: [{ name: options.search, id: 'storage-object-id' }],
      error: null,
    }));
    const download = vi.fn(async (path: string) => ({
      data: objects.get(path) || null,
      error: null,
    }));
    const fake = configureClient({ upload, list, download });

    const result = await uploadPrivateMediaObject(sourceBlob(), {
      ownerId: OWNER,
      stableObjectId: OBJECT_ID,
      name: 'cover.png',
      mime: 'image/png',
    });

    expect(result.newlyCreated).toBe(false);
    expect(result.path).toBe(OWNER + '/' + OBJECT_ID + '.png');
    expect(fake.upload).toHaveBeenCalledOnce();
    expect(fake.list).toHaveBeenCalledWith(OWNER, expect.objectContaining({ search: OBJECT_ID + '.png' }));
    expect(fake.download).toHaveBeenCalledWith(OWNER + '/' + OBJECT_ID + '.png');
  });

  it('fails closed when a deterministic path exists but contains different bytes', async () => {
    const upload = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'The resource already exists' },
    });
    const list = vi.fn().mockResolvedValue({
      data: [{ name: OBJECT_ID + '.png', id: 'storage-object-id' }],
      error: null,
    });
    const download = vi.fn().mockResolvedValue({
      data: new Blob([new Uint8Array([9, 9, 9, 9])], { type: 'image/png' }),
      error: null,
    });
    configureClient({ upload, list, download });

    await expect(uploadPrivateMediaObject(sourceBlob(), {
      ownerId: OWNER,
      stableObjectId: OBJECT_ID,
      name: 'cover.png',
      mime: 'image/png',
    })).rejects.toThrow('二进制内容不一致');
  });

  it('does not treat an absent object after a network failure as a successful upload', async () => {
    const upload = vi.fn().mockRejectedValue(new Error('simulated offline transport'));
    const list = vi.fn().mockResolvedValue({ data: [], error: null });
    configureClient({ upload, list });

    await expect(uploadPrivateMediaObject(sourceBlob(), {
      ownerId: OWNER,
      stableObjectId: OBJECT_ID,
      name: 'cover.png',
      mime: 'image/png',
    })).rejects.toThrow('simulated offline transport');
  });

  it('does not cross owner boundaries even when a caller supplies a stable path', async () => {
    const fake = configureClient({ userId: OTHER_OWNER });

    await expect(uploadPrivateMediaObject(sourceBlob(), {
      ownerId: OWNER,
      stableObjectId: OBJECT_ID,
      name: 'cover.png',
      mime: 'image/png',
    })).rejects.toThrow('当前登录账号与媒体所有者不一致');

    expect(fake.from).not.toHaveBeenCalled();
    expect(fake.upload).not.toHaveBeenCalled();
  });

  it('keeps an indeterminate upload unresolved when the Storage verification query itself fails', async () => {
    const upload = vi.fn().mockRejectedValue(new Error('simulated timeout'));
    const list = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'simulated list permission failure' },
    });
    configureClient({ upload, list });

    await expect(uploadPrivateMediaObject(sourceBlob(), {
      ownerId: OWNER,
      stableObjectId: OBJECT_ID,
      name: 'cover.png',
      mime: 'image/png',
    })).rejects.toThrow('无法核验确定性对象路径');
  });
});
