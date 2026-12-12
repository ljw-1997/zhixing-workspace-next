#!/usr/bin/env python3
"""Offline-first acceptance for Workspace V5 and the shared IndexedDB media store."""

import binascii
import os
import struct
import time
import zlib
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


BASE_URL = os.environ.get("ZHIXING_E2E_BASE_URL", "http://127.0.0.1:4173/")


def tiny_png() -> bytes:
    """Build a valid 1x1 RGBA PNG without external image dependencies."""
    def chunk(kind: bytes, payload: bytes) -> bytes:
        checksum = binascii.crc32(kind + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", checksum)

    header = struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0)
    pixels = zlib.compress(bytes([0, 255, 32, 16, 255]))
    signature = bytes([137, 80, 78, 71, 13, 10, 26, 10])
    return signature + chunk(b"IHDR", header) + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")


def wait_for_preview() -> None:
    deadline = time.monotonic() + 30
    last_error = None
    while time.monotonic() < deadline:
        try:
            with urlopen(BASE_URL, timeout=2) as response:
                if response.status == 200:
                    return
        except (URLError, TimeoutError, OSError) as error:
            last_error = error
        time.sleep(0.5)
    raise RuntimeError(f"Vue preview did not become available at {BASE_URL}: {last_error}")


def inspect_local_persistence(page, title: str) -> dict:
    """Read only the two existing IndexedDB databases and their legacy mirror."""
    return page.evaluate(
        """async (title) => {
          function openDatabase(name) {
            return new Promise((resolve, reject) => {
              const request = indexedDB.open(name);
              request.onerror = () => reject(request.error || new Error('IndexedDB open failed: ' + name));
              request.onsuccess = () => resolve(request.result);
            });
          }
          function read(store, key) {
            return new Promise((resolve, reject) => {
              const request = store.get(key);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error || new Error('IndexedDB read failed'));
            });
          }
          function readAll(store) {
            return new Promise((resolve, reject) => {
              const request = store.getAll();
              request.onsuccess = () => resolve(request.result || []);
              request.onerror = () => reject(request.error || new Error('IndexedDB list failed'));
            });
          }
          const workspaceDb = await openDatabase('zhixing-workspace-next');
          const workspaceRow = await read(workspaceDb.transaction('workspaces', 'readonly').objectStore('workspaces'), 'active');
          workspaceDb.close();
          if (!workspaceRow || !workspaceRow.state) throw new Error('Workspace V5 active row is missing.');
          const note = (workspaceRow.state.notes || []).find((item) => item.title === title);
          if (!note) throw new Error('Offline-created note was not committed to Workspace V5.');
          const mirrorRaw = localStorage.getItem('embedded-lab-workspace-v1');
          if (!mirrorRaw) throw new Error('Legacy localStorage compatibility mirror is missing.');
          const mirror = JSON.parse(mirrorRaw);
          const mirrorNote = (mirror.notes || []).find((item) => item.id === note.id || item.title === title);
          if (!mirrorNote) throw new Error('Legacy compatibility mirror does not contain the new note.');
          const referencePattern = new RegExp('indexeddb-media://' + '([0-9a-f-]{36})', 'gi');
          const noteReferences = [...new Set([...String(note.content || '').matchAll(referencePattern)].map((match) => match[0]))];
          const mirrorReferences = [...new Set([...String(mirrorNote.content || '').matchAll(referencePattern)].map((match) => match[0]))];
          if (noteReferences.length !== 2) throw new Error('Expected one image and one attachment reference in Workspace V5.');
          if (mirrorReferences.length !== 2 || noteReferences.some((ref) => !mirrorReferences.includes(ref))) {
            throw new Error('Legacy compatibility mirror media references differ from Workspace V5.');
          }
          const mediaDb = await openDatabase('zhixing-workspace-media');
          const mediaRecords = await readAll(mediaDb.transaction('media', 'readonly').objectStore('media'));
          const mediaRows = await Promise.all(noteReferences.map(async (reference) => {
            const id = reference.slice('indexeddb-media://'.length);
            const record = mediaRecords.find((item) => item.id === id);
            if (!record || !(record.blob instanceof Blob)) throw new Error('Media Blob is missing for ' + reference);
            return {
              reference,
              name: record.name,
              type: record.type,
              size: record.size,
              blobType: record.blob.type,
              blobSize: record.blob.size,
              bytes: Array.from(new Uint8Array(await record.blob.arrayBuffer())),
            };
          }));
          const result = {
            workspaceDbVersion: workspaceDb.version,
            workspaceSchemaVersion: workspaceRow.schemaVersion,
            workspaceSource: workspaceRow.source,
            noteId: note.id,
            noteReferences,
            mirrorReferences,
            mediaDbVersion: mediaDb.version,
            mediaIndexNames: Array.from(mediaDb.transaction('media', 'readonly').objectStore('media').indexNames),
            mediaRows,
            persistCalls: Number(window.__zhixingPersistCalls || 0),
            online: navigator.onLine,
          };
          mediaDb.close();
          return result;
        }""",
        title,
    )


def main() -> None:
    wait_for_preview()
    page_errors: list[str] = []
    console_errors: list[str] = []
    supabase_requests: list[str] = []

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        context.add_init_script(
            """(() => {
              window.__zhixingPersistCalls = 0;
              try {
                const storage = navigator.storage;
                if (storage && typeof storage.persist === 'function') {
                  const original = storage.persist.bind(storage);
                  Object.defineProperty(storage, 'persist', {
                    configurable: true,
                    value: (...args) => {
                      window.__zhixingPersistCalls += 1;
                      return original(...args);
                    }
                  });
                }
              } catch (_) {
                // Persistence is best-effort; database durability is verified separately.
              }
            })();"""
        )
        page = context.new_page()
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        page.on(
            "console",
            lambda message: console_errors.append(message.text) if message.type == "error" else None,
        )
        page.on(
            "request",
            lambda request: supabase_requests.append(request.url)
            if "supabase.co" in request.url.lower() or "supabase.com" in request.url.lower()
            else None,
        )

        try:
            page.goto(BASE_URL, wait_until="domcontentloaded")
            expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
            navigation = page.get_by_role("navigation", name="主导航")
            expect(navigation).to_be_visible(timeout=15000)

            # Load the lazy route and its component chunks before disconnecting.
            navigation.get_by_role("link", name="知识库").click()
            expect(page.locator(".knowledge-page .page-intro h2")).to_have_text("我的知识库")
            assert page.evaluate("navigator.onLine") is True

            # Initialize the first-party hash worker while online. The production
            # media adapter keeps this worker alive across editor instances, so
            # the actual upload below proves offline IndexedDB writes rather than
            # relying on a worker-script fetch that starts only after disconnection.
            page.locator(".knowledge-page .page-intro button").click()
            warmup = page.get_by_role("dialog", name="新增知识卡片")
            expect(warmup).to_be_visible()
            warmup.locator(".knowledge-edit-form input").nth(0).fill("E2E 媒体 Worker 预热（不保存）")
            warmup.locator(".knowledge-edit-form input").nth(1).fill("E2E")
            warmup.locator('input[type="file"]').nth(1).set_input_files({
                "name": "e2e-worker-warmup.txt",
                "mimeType": "text/plain",
                "buffer": b"Initialize the local hash worker while online.",
            })
            expect(warmup.locator(".knowledge-attachment-node")).to_be_visible(timeout=10000)
            warmup.get_by_role("button", name="取消").click()
            expect(warmup).to_have_count(0)
            assert page.evaluate("navigator.onLine") is True

            context.set_offline(True)
            assert page.evaluate("navigator.onLine") is False, "Browser must be genuinely offline during writes."

            # Create a new note and both media types while the browser is offline.
            page.locator(".knowledge-page .page-intro button").click()
            dialog = page.get_by_role("dialog", name="新增知识卡片")
            expect(dialog).to_be_visible()
            title = "E2E 离线本地保存完整性"
            dialog.locator(".knowledge-edit-form input").nth(0).fill(title)
            dialog.locator(".knowledge-edit-form input").nth(1).fill("离线与媒体持久化")
            editor = dialog.locator('.knowledge-editor-surface[role="textbox"]')
            editor.fill("断网期间新建的正文。图片和附件应写入共享 IndexedDB 媒体库。")

            image_bytes = tiny_png()
            attachment_bytes = b"Offline IndexedDB persistence verification.\n"
            dialog.locator('input[type="file"]').nth(0).set_input_files({
                "name": "e2e-offline-image.png",
                "mimeType": "image/png",
                "buffer": image_bytes,
            })
            expect(dialog.locator(".knowledge-image-node img")).to_be_visible(timeout=10000)
            dialog.locator('input[type="file"]').nth(1).set_input_files({
                "name": "e2e-offline-attachment.txt",
                "mimeType": "text/plain",
                "buffer": attachment_bytes,
            })
            expect(dialog.locator(".knowledge-attachment-node")).to_be_visible(timeout=10000)
            dialog.get_by_role("button", name="保存知识卡片").click()
            card = page.locator(".knowledge-card").filter(has_text=title)
            expect(card).to_be_visible(timeout=10000)

            # Inspect Workspace V5, the V21.2.10-compatible localStorage mirror,
            # and every referenced media Blob before reconnecting.
            persisted = inspect_local_persistence(page, title)
            assert isinstance(persisted["workspaceDbVersion"], int) and persisted["workspaceDbVersion"] >= 1, f"Invalid workspace IndexedDB version: {persisted['workspaceDbVersion']!r}"
            assert persisted["workspaceSchemaVersion"] == 5
            assert persisted["workspaceSource"] in ("fresh", "legacy-localStorage")
            assert persisted["mediaDbVersion"] == 5
            assert {"createdAt", "contentHash", "dedupeKey", "fingerprintKey", "fingerprintPending"}.issubset(
                set(persisted["mediaIndexNames"])
            )
            assert set(persisted["noteReferences"]) == set(persisted["mirrorReferences"])
            assert len(persisted["mediaRows"]) == 2
            media_by_name = {row["name"]: row for row in persisted["mediaRows"]}
            image_record = media_by_name["e2e-offline-image.png"]
            attachment_record = media_by_name["e2e-offline-attachment.txt"]
            assert image_record["type"] == image_record["blobType"] == "image/png"
            assert image_record["size"] == image_record["blobSize"] == len(image_bytes)
            assert image_record["bytes"] == list(image_bytes)
            assert attachment_record["type"] == attachment_record["blobType"] == "text/plain"
            assert attachment_record["size"] == attachment_record["blobSize"] == len(attachment_bytes)
            assert attachment_record["bytes"] == list(attachment_bytes)
            assert persisted["persistCalls"] >= 1, "Media database open must request persistent browser storage."

            assert not page_errors, f"Unexpected page errors while offline: {page_errors}"
            assert not supabase_requests, f"Offline local write unexpectedly contacted Supabase: {supabase_requests}"

            # Reconnect, reload and verify the same stable references resolve.
            context.set_offline(False)
            page.reload(wait_until="networkidle")
            navigation = page.get_by_role("navigation", name="主导航")
            navigation.get_by_role("link", name="知识库").click()
            expect(page.locator(".knowledge-page .page-intro h2")).to_have_text("我的知识库", timeout=10000)
            restored_card = page.locator(".knowledge-card").filter(has_text=title)
            expect(restored_card).to_be_visible(timeout=10000)
            restored_card.locator(".knowledge-card-open").click()
            detail = page.get_by_role("dialog", name="知识卡片详情")
            detail_editor = detail.locator(".knowledge-detail-body .knowledge-editor-surface")
            expect(detail_editor.locator(".knowledge-image-node img")).to_be_visible(timeout=10000)
            expect(detail_editor.locator(".knowledge-attachment-node")).to_be_visible(timeout=10000)

            with page.expect_download(timeout=10000) as download_info:
                detail_editor.locator(".knowledge-attachment-node").click()
            downloaded = download_info.value
            assert downloaded.suggested_filename == "e2e-offline-attachment.txt"
            with open(downloaded.path(), "rb") as downloaded_file:
                assert downloaded_file.read() == attachment_bytes

            # Reload once more: references must remain stable and blobs must not
            # be duplicated or silently replaced by remote/data URLs.
            page.reload(wait_until="networkidle")
            navigation = page.get_by_role("navigation", name="主导航")
            navigation.get_by_role("link", name="知识库").click()
            restored_card = page.locator(".knowledge-card").filter(has_text=title)
            expect(restored_card).to_be_visible(timeout=10000)
            final_persisted = inspect_local_persistence(page, title)
            assert set(final_persisted["noteReferences"]) == set(persisted["noteReferences"])
            assert {row["name"] for row in final_persisted["mediaRows"]} == {
                "e2e-offline-image.png", "e2e-offline-attachment.txt"
            }
            assert not page_errors, f"Unexpected Vue page errors: {page_errors}"
            assert not console_errors, f"Unexpected browser console errors: {console_errors}"
            assert not supabase_requests, f"Local persistence test unexpectedly contacted Supabase: {supabase_requests}"

            print(
                "PASS: offline knowledge creation and media upload, Workspace V5 IndexedDB commit, "
                "V21.2.10 localStorage mirror parity, version-5 media Blob byte integrity, "
                "persistent-storage request, reconnect/reload restoration and exact attachment download."
            )
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
