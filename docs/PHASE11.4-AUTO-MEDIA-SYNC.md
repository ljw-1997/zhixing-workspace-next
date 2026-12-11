# Phase 11.4 — Automatic media-aware workspace push

## Behaviour

After the current authenticated account has an established remote baseline, subsequent local workspace saves are automatically pushed after an 850 ms debounce.

The baseline may be established only by one of these confirmed paths:

- A full remote snapshot has the same normalized workspace fingerprint as the local workspace.
- The user explicitly completes the first push to an empty cloud workspace.
- The user explicitly applies a reviewed remote snapshot to the local workspace.

A missing cloud row (revision 0) never enables automatic push. Initial migration always requires the user to review and confirm the direction.

## Media and revision transaction

Every automatic push:

1. Takes an immutable Workspace V5 snapshot and captures its fingerprint and expected remote revision.
2. Runs the same `prepareWorkspaceMediaForCloud` service as manual sync. Local/embedded binaries are validated, uploaded with stable object IDs and bounded concurrency, and recorded in the durable media-reconciliation queue before upload.
3. Re-checks account, revision, conflict/external-change state, open drafts and the local fingerprint after preparation. A stale snapshot is not submitted.
4. Calls the existing revision compare-and-swap write service. A conflict never force-overwrites the remote row.
5. Only after a successful CAS acknowledgement does it remove the exact uploaded-reference entries from the media reconciliation queue.
6. Uses the existing local fingerprint CAS to replace local media references. If a newer local edit exists, that newer state and original IndexedDB blobs are preserved and scheduled for a follow-up push.

Realtime self-write events are recognized only when both the next revision and the exact prepared snapshot fingerprint match the in-flight write. This avoids treating the app's own commit as an external conflict.

## Pause and retry rules

Automatic push is paused when:

- No remote baseline exists or remote revision is 0.
- A newer/different remote revision is observed.
- An external tab/legacy mirror update is detected.
- An editor draft is open.
- Password recovery, workspace recovery, legacy import or schema validation protection is active.
- The authenticated user changes.

Transient transport/server failures retry with exponential backoff starting at 4 seconds and capped at 5 minutes. The CAS write itself also uses its existing bounded retry. Non-retryable validation or ownership errors pause automatic push and require the user to inspect/review the remote state before resuming.

Manual push and pull share a coordinator lock with automatic push. They cannot race another automatic write.

## Scope boundary

This phase restores automatic **local-to-cloud push**. A newly observed remote snapshot is never applied automatically over local data; the user must review and explicitly pull it. Automatic remote-to-local replacement remains intentionally disabled to avoid silent cross-device data loss.

Automatic Storage orphan-GC and retry scheduling from V21.2.10 remain a separate migration. Manual cloud-media cleanup is already available with its 24-hour grace and double-scan checks.

## Validation

- Unit tests cover the automatic push admission policy, empty-cloud first migration, conflict/draft/recovery gates and debounce/retry bounds.
- Contract tests verify that auto push uses the media preparation service, exact revision CAS, post-CAS reconciliation acknowledgement, local fingerprint CAS, Realtime self-write matching, and manual/automatic single-flight serialization.
- Real two-browser/two-device, transient network failure and Auth user-isolation tests are still required before declaring end-to-end acceptance complete.