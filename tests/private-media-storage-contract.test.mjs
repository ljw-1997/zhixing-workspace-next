import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const [transport, helpers, knowledge, zip, cloudInventory] = await Promise.all([
  read('../src/infrastructure/supabase/mediaStorage.ts'),
  read('../src/domain/media/private-media-utils.mjs'),
  read('../src/services/knowledgeMediaRepository.ts'),
  read('../src/services/workspaceZipBackupService.ts'),
  read('../src/services/cloudMediaRepository.ts'),
]);

test('shared Storage transport always scopes operations to the authenticated owner', () => {
  assert.match(transport, /client\.auth\.getUser\(\)/);
  assert.match(transport, /expectedOwnerId/);
  assert.match(transport, /ownerId !== expectedOwnerId\.toLowerCase\(\)/);
  assert.match(transport, /getAuthenticatedStorageContext\(parsed\.ownerId\)/);
  assert.match(helpers, /parsePrivateMediaReference/);
  assert.match(helpers, /PRIVATE_MEDIA_BUCKET = 'knowledge-media'/);
});

test('uploads never overwrite and ambiguous retries require byte-for-byte verification', () => {
  assert.match(transport, /\.upload\(path, blob, \{[\s\S]*?upsert: false/);
  assert.match(transport, /stableObjectId/);
  assert.match(transport, /verifyExistingUpload/);
  assert.match(transport, /areMediaBlobsEqual\(expectedBlob, existingBlob\)/);
  assert.doesNotMatch(transport, /\.remove\s*\(/);
  assert.doesNotMatch(transport, /upsert:\s*true/);
});

test('shared MIME and size validation rejects executable content and oversized objects', () => {
  assert.match(transport, /assertPrivateMediaBlob\(blob\)/);
  assert.match(transport, /isSupportedPrivateMediaMime\(mime\)/);
  assert.match(helpers, /MAX_PRIVATE_MEDIA_BYTES = 50 \* 1024 \* 1024/);
  assert.match(helpers, /application\/pdf/);
  assert.doesNotMatch(helpers, /image\/svg\+xml/);
  assert.doesNotMatch(helpers, /text\/html/);
});

test('Vue knowledge media uploads and signed URL creation use the shared transport', () => {
  assert.match(knowledge, /uploadPrivateMediaObject\(file, \{ name, mime \}\)/);
  assert.match(knowledge, /createPrivateMediaSignedUrl\(reference/);
  assert.match(knowledge, /getLocalMediaStore\(\)/);
  assert.match(knowledge, /putManyDeduplicated/);
  assert.match(knowledge, /discardKnowledgeMediaReferences/);
});

test('full ZIP backup downloads cloud objects through the shared transport and still stages restores', () => {
  assert.match(zip, /downloadPrivateMediaObject\(reference\)/);
  assert.match(zip, /uploadKnowledgeMedia\(uploadFile, kind\)/);
  assert.match(zip, /assertWorkspaceFingerprint\(expectedFingerprint\)/);
  assert.match(zip, /discardKnowledgeMediaReferences\(createdReferences, expectedStamps\)/);
});

test('cloud inventory listing stays read-only; a separate manual service owns orphan deletion', () => {
  assert.match(cloudInventory, /\.list\(folderPath/);
  const inventoryStart = cloudInventory.indexOf('export async function inspectCloudMediaRepository()');
  const cleanupStart = cloudInventory.indexOf('function assertCleanupCoordinator(');
  assert.ok(inventoryStart >= 0 && cleanupStart > inventoryStart);
  const inventoryOnly = cloudInventory.slice(inventoryStart, cleanupStart);
  assert.doesNotMatch(inventoryOnly, /\.upload\s*\(/);
  assert.doesNotMatch(inventoryOnly, /\.remove\s*\(/);
  assert.doesNotMatch(inventoryOnly, /\.move\s*\(/);
  assert.match(cloudInventory, /cleanupCloudMediaCandidates/);
});
