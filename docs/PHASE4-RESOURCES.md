# Phase 4 — Resource Library Migration

## Scope

The resources route is now a dedicated Vue page instead of the former read-only collection view. The data contract remains the V21.2.10 / workspace V5 `resources` array; no database schema migration or Supabase table is required.

## User-facing behavior

- Create, edit, inspect, and delete resource entries.
- Open only absolute HTTP/HTTPS URLs in a new tab with `rel="noopener noreferrer"`.
- Reject blank titles, non-HTTP(S) URLs, embedded URL credentials, control characters, duplicate URLs, and overlong fields.
- Normalize URL scheme/host through the platform URL parser. URL paths remain case-sensitive during duplicate checks.
- Filter by category and tag; category values already present in older workspaces stay visible.
- Search title, URL, category, tag, and description.
- Derive tag chips from resources currently in the workspace; stale tag/category selections safely fall back to the full collection.
- Delete uses an undo snapshot for 10 seconds. The pending undo queue is session-persisted and is cleared when the entire workspace is replaced by legacy import, JSON import, or remote apply.

## Architecture

- `src/domain/resources/resource-utils.mjs`: URL normalization, field validation, duplicate detection, and pure list/filter view model.
- `src/domain/resources/resource-utils.d.mts`: TypeScript declaration for the `.mjs` module.
- `src/views/ResourcesView.vue`: resource library UI, forms, details, filtering, and undo affordance.
- `src/stores/workspace.ts`: resource mutations routed through `commitMutation`, optimistic edit snapshot checks, duplicate checks inside the IndexedDB transaction, and timed delete undo.
- `src/app/router.ts`: `/resources` routes to `ResourcesView.vue`; `/knowledge` remains on the read-only collection view until the rich editor and attachment lifecycle are migrated.

## Validation

The resource domain and store contract tests cover URL and field validation, duplicate handling, category/tag derivation, combined filters, stale-filter recovery, IndexedDB mutation boundaries, optimistic concurrency checks, undo restoration, and safe external-link attributes.

Run:

```bash
npm ci
npm run typecheck
npm test
npm run test:legacy
npm run build
```

The existing V21.2.10 legacy regression suite remains part of CI and must continue to pass.
