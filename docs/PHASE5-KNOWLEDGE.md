# Phase 5 — Knowledge library migration

## Scope

The `/knowledge` route now uses the Vue knowledge library instead of the read-only collection view. It provides note creation, editing, detail reading, deletion with a 10-second undo window, category grouping/filtering, and search over note titles, categories, and extracted plain text.

The V21.2.10 `KnowledgeNote` contract and Workspace Schema V5 remain unchanged. Rich content stays in `KnowledgeNote.content` as HTML; no table migration or new Supabase table is required.

## Rich editor compatibility

The editor is built on Tiptap and keeps the legacy formatting vocabulary: paragraph and H1–H4 styles, blockquote/code block, fonts, six font sizes, text colors, highlights, bold/italic/underline/strike, superscript/subscript, alignment, indentation, ordered/unordered lists, links, horizontal rules, configurable tables (1–12 rows and 1–8 columns), images, and downloadable attachments.

Old `<font>` markup is converted to safe inline styles. The HTML sanitizer removes scripts, event handlers, embedded active content, unsafe URL schemes, and unsupported CSS while preserving known legacy formatting and stable media references. External `http(s)` images and attachment links remain readable for compatibility.

## Media storage

- One file is limited to 50 MiB; SVG/HTML/script content is not accepted as an embedded image/attachment.
- When authenticated, files are uploaded to the existing private `knowledge-media` Supabase bucket using a user-scoped object path. The saved workspace stores an opaque `supabase-storage://` reference, not a public URL.
- When signed out, the existing `public/legacy/media-store.js` IndexedDB repository is loaded before the Vue app and stores the binary. The note stores only an `indexeddb-media://` reference.
- Signed storage downloads are generated on demand and cached for a bounded period; the owner UUID in a cloud reference must match the current authenticated user.
- New uploads are leased during editing. Uploads inserted in an editor that is cancelled or detached before saving are discarded only after checking saved references, legacy mirror references, timestamps and cross-tab leases. Existing or reused media is never deleted by this draft cleanup path.

## Deliberately retained legacy boundary

The full V21.2.10 workbench remains available from the Vue knowledge page. It is still the supported interface for full ZIP media backup/restore, historical attachment migration and the legacy Storage cleanup/retry workflow. Phase 5 does not remove that path or automatically garbage-collect every historical media object removed from a saved note; cleanup of persisted objects remains conservative to avoid deleting media still referenced by another note, undo record, tab or device.

## Validation

Before merging/releasing, run:

```bash
npm ci
npm run typecheck
npm test
npm run test:legacy
npm run build
```

The existing legacy regression suite is part of the gate; the new editor must not be treated as replacing the old workbench until browser-level parity tests cover rich formatting, upload cancellation, attachment download, media reference migration, ZIP restore and cross-device sync.
