# Phase 11.3 — Safe manual cloud-media cleanup

## Scope

The Vue Settings page supports a manually confirmed, bounded cleanup of old orphan objects in the private `knowledge-media` bucket. It also reconciles the V21.2.10 owner-scoped pending-GC queue through the same manual cleanup protocol.

This is intentionally **not** a background garbage collector. Legacy pending-GC entries are treated as cleanup intents, not live references; they are never executed directly. The old queue stores only object paths, not enqueue timestamps. Therefore, when Vue first sees a queued object, it starts a new local 24-hour *unreferenced observation window*; it does not assume that the Storage upload timestamp proves how long the file has been orphaned. Background retry timers remain available through the compatibility app, but Vue users no longer have to open it to manually process a queued orphan.

## Eligibility

An object is a cleanup candidate only when all of the following are true:

- The Storage listing and every reference source were scanned completely.
- No current local or remote workspace, recovery snapshot, undo queue, active editor or cross-tab lease references it.
- It is not present in the newer media-reconciliation queue. A legacy pending-GC queue entry is only an intent to retry cleanup and does not itself protect the object; the full live-reference scan and the separate 24-hour unreferenced-observation window must still pass.
- A local owner-scoped grace ledger records the first complete scan that found the object unreferenced under one matching local/remote workspace baseline. That observation must be at least 24 hours old.
- The object has valid `created_at` and `updated_at` timestamps, and both show that it has been unchanged for at least 24 hours.
- The local and remote workspace fingerprints are identical and the current authenticated user matches the owner UUID in the Storage path.
- The sync coordinator is connected, the observed remote revision is still current, no local changes are waiting to be pushed, no remote conflict/external change exists, and no editor draft is open.

The grace ledger is local-only non-business metadata in browser localStorage. It is keyed by the authenticated owner and bound to the remote revision, local/remote fingerprints, queue state and Storage metadata. A revision/fingerprint change, new reference, new reconciliation entry, queue-state change or metadata change resets the observation window. It is written only after a complete scan with a matching local/remote baseline. If reading/writing the ledger fails, or it exceeds its bounded size, the scan is marked incomplete and cleanup is disabled.

Missing timestamps, malformed paths, incomplete scans, unknown queue state, invalid metadata or an unconfirmed baseline fail closed.

## Deletion protocol

When the user clicks the manual cleanup action and confirms:

1. The service authenticates the current user and checks the live sync coordinator state.
2. It performs a complete reference + Storage scan and compares the exact selected candidate metadata to the user's reviewed inventory.
3. It performs a second complete scan. Owner, revision, local/remote fingerprints, object size, creation time and update time must still match.
4. It re-reads the Auth identity, IndexedDB workspace row and remote workspace row immediately before deletion.
5. It calls `storage.from('knowledge-media').remove(paths)` for at most 100 paths. The database is not used to delete Storage objects; existing Storage RLS remains the enforcement boundary for the user's UUID folder.
6. It performs a final inventory and reports only objects verified absent from Storage.
7. Only after that final scan proves an object absent does it remove the exact matching path from the current owner's legacy pending-GC queue and grace ledger. Unselected, still-present, foreign, malformed or otherwise unresolved queue entries are preserved.

Any error before step 5 stops without a delete request. A network error after step 5 may leave the outcome ambiguous; the UI asks the user to rescan and does not encourage blind retries. If the Storage deletion is verified but the browser cannot update the legacy queue, the delete is still reported as verified and a separate warning explains that the stale queue entry was retained.

## Important concurrency boundary

Supabase Storage removal and the PostgreSQL workspace row are separate operations; they are not one atomic transaction. The double scan, revision checks, 24-hour grace and small user-confirmed batches reduce risk, but a different device could theoretically add a reference in the tiny interval after the final revision read and before the Storage delete request. For that reason, this maintenance action remains manual, conservative and limited to old objects. Do not run bulk cleanup scripts against this bucket.

## Production verification

- The connected project's `storage.objects` RLS policies were inspected on 2026-12-11. The existing `knowledge_media_delete_own` policy restricts deletes to the authenticated user's own `knowledge-media` UUID folder.
- The change does not modify bucket visibility, RLS, SQL schema, Auth configuration, or existing objects.
- Unit/contract tests cover first-seen orphan grace, workspace baseline resets, Storage metadata changes, newer reconciliation-queue blocking, legacy pending-GC intent handling, exact owner-queue pruning, batch limits, owner scoping, double scans and post-delete verification.
- A real browser test with a disposable test user and disposable Storage objects is still required before enabling cleanup in normal use.
