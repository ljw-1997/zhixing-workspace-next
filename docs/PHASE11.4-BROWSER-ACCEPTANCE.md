# Phase 11.4 — Disposable-user browser acceptance runbook

## Purpose

This runbook describes the first real-browser acceptance of the Vue manual cloud-media cleanup flow added in Phase 11.3. It is an operational test, not a substitute for the unit and contract suite.

**Do not use a normal user account or production media.** Use a newly registered, disposable Supabase Auth user and one uniquely named test object in that user's UUID folder. Never place a password, access token, publishable key, or service-role/secret key in this document, a commit, an issue, or a screenshot.

## Environment boundary

- Use the deployed Vue application and its configured Supabase project.
- The `knowledge-media` bucket must remain private.
- Use only the test user's own authenticated session and the app's normal client-side upload path. Do not use a service-role key or administrative Storage operation to create or delete the fixture.
- The test user must have no valuable workspace data. Do not run the cleanup action against any account that contains real user content.
- The cleanup action is irreversible. Test exactly one known fixture object in the first deletion run.

## Prepare a disposable test account and fixture

1. Register a new account through **Settings & Data → Supabase connection → Account authentication**. Complete email confirmation if the project requires it, then sign in.
2. Record the Auth user UUID locally for matching the Storage folder. Do not commit it to the repository.
3. Establish a clean remote workspace baseline for this test account. Read the cloud version and manually push the disposable test workspace if it has no remote row yet. Confirm the sync coordinator is connected and local/remote workspace fingerprints match.
4. Create exactly one uniquely named, disposable media object under the test user's own UUID folder using the normal authenticated upload path. Make sure the object has no remaining live reference in the local or remote workspace, Recovery snapshots, undo queues, active editor, cross-tab leases, or media-reconciliation queue. Do not delete the Storage object while detaching its reference.
5. Open **Settings & Data → Cloud media inventory and cleanup** and run a complete scan. Confirm the report belongs to the disposable user, the local and remote fingerprints match, and there are no scan issues. This first complete scan establishes the local 24-hour unreferenced-observation window.

If the app's normal upload/edit flow cannot leave a test object in Storage without a live reference, stop and record that limitation. Do not work around it with privileged credentials.

## Respect the two independent 24-hour protections

The candidate must satisfy both:
- The Storage object's `created_at` and `updated_at` metadata must be at least 24 hours old and unchanged.
- The browser-local unreferenced-observation ledger must have observed the object as unreferenced for at least 24 hours under the same verified workspace baseline.

Keep the same browser profile and do not clear site data, localStorage, or the app's browser storage between the first scan and the final scan. Keep the same test account signed in. Do not change the local or remote workspace during this interval. A changed workspace revision/fingerprint, Storage metadata, queue state, or reference state must restart or invalidate eligibility.

After at least 24 hours, run another complete scan. Proceed only when the report is still complete, local and remote fingerprints still match, the remote revision is unchanged, and the candidate list contains exactly the intended fixture object.

## Execute the one-object deletion test

1. Verify the displayed object path is inside the disposable user's UUID folder and matches the unique fixture name.
2. Verify no other candidate is selected for the batch. The UI must show no more than one object for this first live deletion.
3. Click **Review and clean this batch** and read the confirmation carefully. Cancel if the path, account, count, or size is unexpected.
4. Confirm the UI reports final Storage absence for the test object. A Storage API success response alone is not sufficient.
5. If the object originated in the V21.2.10 pending-GC queue, verify that only the exact path proven absent is removed from that disposable user's queue. Any other, malformed, foreign, or unresolved queue entry must remain.
6. Re-scan and verify the test object remains absent.

## Negative and isolation checks

Record these checks without deleting anything:

- A signed-out browser cannot run a cleanup.
- A different Auth user cannot list or delete the first user's UUID folder.
- An incomplete Storage/reference scan disables cleanup.
- A local/remote fingerprint mismatch or changed remote revision blocks cleanup.
- A new live reference or a newer media-reconciliation entry removes the object from eligibility.
- Changed or invalid Storage timestamps, a reset grace ledger, or loss of localStorage access fails closed.
- An ambiguous network error after a delete request prompts a re-scan and is not treated as proof of success.

Do not manufacture production state to force these conditions. Use only disposable test data.

## Evidence and teardown

Record the date/time, browser/version, test user's non-secret identifier (keep it in private test notes, not source control), fixture path, scan completeness, fingerprints/revision match, final absence result, and any warning shown. Redact email addresses, tokens, cookies, and unrelated object paths from screenshots.

After the test:
1. Confirm the fixture object and any other test-only Storage objects are absent.
2. Export or retain only the non-sensitive test evidence needed for review.
3. Delete the disposable Auth user through the Supabase Dashboard only after Storage cleanup has been verified.
4. Confirm no test-only object remains in Storage.

## Acceptance decision

The browser acceptance is **PASS** only when the intended disposable object is deleted and independently confirmed absent, all negative/isolation checks behave fail-closed, and no unrelated object or queue entry is changed.

A green GitHub Actions build, unit test, contract test, or mocked browser-context test is not evidence that this live Storage acceptance passed. Until this runbook is completed with a disposable account, keep the production cleanup operation manual and conservative.
