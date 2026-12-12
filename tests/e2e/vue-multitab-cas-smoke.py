#!/usr/bin/env python3
"""Real multi-tab IndexedDB CAS and unsaved-draft protection in isolated Chromium."""

import os
import time
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


BASE_URL = os.environ.get("ZHIXING_E2E_BASE_URL", "http://127.0.0.1:4173/")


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


def open_resources(page):
    expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
    navigation = page.get_by_role("navigation", name="主导航")
    navigation.get_by_role("link", name="资源收藏").click()
    expect(page.locator(".resources-page .page-intro h2")).to_have_text("资源收藏", timeout=10000)


def open_create_form(page):
    page.locator(".resources-page .page-intro").get_by_role("button", name="＋ 添加资源").click()
    dialog = page.get_by_role("dialog", name="添加资源")
    expect(dialog).to_be_visible()
    return dialog


def fill_resource_form(dialog, *, title: str, url: str, description: str) -> None:
    dialog.locator("#resource-title").fill(title)
    dialog.locator("#resource-url").fill(url)
    dialog.locator("#resource-category").fill("多标签页验收")
    dialog.locator("#resource-tag").fill("CAS")
    dialog.locator("#resource-description").fill(description)


def create_resource(page, *, title: str, url: str, description: str) -> None:
    dialog = open_create_form(page)
    fill_resource_form(dialog, title=title, url=url, description=description)
    dialog.get_by_role("button", name="保存资源").click()
    expect(dialog).to_have_count(0)
    expect(page.locator(".resource-tile").filter(has_text=title)).to_be_visible(timeout=10000)


def inspect_workspace(page) -> dict:
    return page.evaluate(
        """async () => {
          const open = () => new Promise((resolve, reject) => {
            const request = indexedDB.open('zhixing-workspace-next');
            request.onerror = () => reject(request.error || new Error('Cannot open workspace IndexedDB'));
            request.onsuccess = () => resolve(request.result);
          });
          const db = await open();
          const row = await new Promise((resolve, reject) => {
            const request = db.transaction('workspaces', 'readonly').objectStore('workspaces').get('active');
            request.onerror = () => reject(request.error || new Error('Cannot read active workspace'));
            request.onsuccess = () => resolve(request.result);
          });
          db.close();
          if (!row || !row.state) throw new Error('Active Workspace V5 row is missing.');
          const mirrorRaw = localStorage.getItem('embedded-lab-workspace-v1');
          if (!mirrorRaw) throw new Error('Legacy compatibility mirror is missing.');
          const mirror = JSON.parse(mirrorRaw);
          return {
            schemaVersion: row.schemaVersion,
            fingerprint: row.fingerprint,
            resourceTitles: (row.state.resources || []).map((item) => item.title),
            mirrorTitles: (mirror.resources || []).map((item) => item.title),
          };
        }"""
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
        page_a = context.new_page()
        page_b = context.new_page()
        page_c = context.new_page()

        # Tab C deliberately misses both cross-tab notification mechanisms.
        # Its stale write must still be rejected by the IndexedDB transaction CAS.
        page_c.add_init_script(
            """(() => {
              const nativeAdd = window.addEventListener.bind(window);
              window.addEventListener = (type, listener, options) => {
                if (type === 'storage') return;
                return nativeAdd(type, listener, options);
              };
              window.BroadcastChannel = undefined;
            })();"""
        )

        for page in (page_a, page_b, page_c):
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
            # All three pages share one real Chromium profile and the same IndexedDB.
            for page in (page_a, page_b, page_c):
                page.goto(BASE_URL, wait_until="domcontentloaded")
                open_resources(page)

            initial = inspect_workspace(page_c)
            assert initial["schemaVersion"] == 5
            initial_fingerprint = initial["fingerprint"]

            # Tabs B and C both hold unsaved forms based on the same initial snapshot.
            draft_b = open_create_form(page_b)
            fill_resource_form(
                draft_b,
                title="E2E 多标签草稿-B-不得覆盖",
                url="https://example.com/multitab-draft-b",
                description="此表单必须在另一标签页保存后继续保留，不能静默覆盖。",
            )
            expect(draft_b.locator("form[data-workspace-draft='true']")).to_be_visible()

            draft_c = open_create_form(page_c)
            fill_resource_form(
                draft_c,
                title="E2E CAS 竞态-C-必须拒绝",
                url="https://example.com/multitab-cas-c",
                description="即使跨标签通知丢失，过期 fingerprint 也不能写入。",
            )

            # Tab A commits one new resource. Normal tabs must freeze on the
            # BroadcastChannel/storage signal while preserving their live drafts.
            winner_title = "E2E 多标签胜出-A-唯一提交"
            create_resource(
                page_a,
                title=winner_title,
                url="https://example.com/multitab-winner-a",
                description="此项是唯一允许提交的并发写入。",
            )

            warning_b = page_b.locator(".resources-page .notice-panel.warning-panel")
            expect(warning_b).to_be_visible(timeout=10000)
            expect(warning_b).to_contain_text("当前已暂停编辑")
            save_b = draft_b.get_by_role("button", name="保存资源")
            expect(save_b).to_be_disabled()
            expect(draft_b.locator("#resource-title")).to_have_value("E2E 多标签草稿-B-不得覆盖")
            expect(draft_b.locator("#resource-url")).to_have_value("https://example.com/multitab-draft-b")
            expect(draft_b.locator("#resource-description")).to_have_value(
                "此表单必须在另一标签页保存后继续保留，不能静默覆盖。"
            )

            # Tab C missed both notifications and still offers Save. The repository
            # transaction must compare the stale in-memory fingerprint with the
            # current durable row and reject this second writer atomically.
            expect(page_c.locator(".resources-page .notice-panel.warning-panel")).to_have_count(0)
            save_c = draft_c.get_by_role("button", name="保存资源")
            expect(save_c).to_be_enabled()
            save_c.click()
            expect(draft_c.get_by_role("alert")).to_contain_text(
                "工作区已在另一个浏览器标签页中更新", timeout=10000
            )
            expect(draft_c).to_be_visible()
            expect(draft_c.locator("#resource-title")).to_have_value("E2E CAS 竞态-C-必须拒绝")
            expect(draft_c.locator("#resource-url")).to_have_value("https://example.com/multitab-cas-c")

            durable = inspect_workspace(page_a)
            assert durable["fingerprint"] != initial_fingerprint, "Winning transaction must advance the durable fingerprint."
            assert durable["resourceTitles"].count(winner_title) == 1
            assert "E2E 多标签草稿-B-不得覆盖" not in durable["resourceTitles"]
            assert "E2E CAS 竞态-C-必须拒绝" not in durable["resourceTitles"]
            assert durable["mirrorTitles"] == durable["resourceTitles"], "Legacy mirror must reflect only the committed row."
            assert len(durable["resourceTitles"]) == 1, durable["resourceTitles"]

            # A fresh reload sees the winning transaction and neither rejected draft.
            page_c.reload(wait_until="networkidle")
            open_resources(page_c)
            expect(page_c.locator(".resource-tile")).to_have_count(1)
            expect(page_c.locator(".resource-tile").filter(has_text=winner_title)).to_be_visible()
            expect(page_c.locator(".resource-tile").filter(has_text="草稿-B-不得覆盖")).to_have_count(0)
            expect(page_c.locator(".resource-tile").filter(has_text="竞态-C-必须拒绝")).to_have_count(0)

            # Tab B's unsaved text remained visible after the conflict; the warning
            # explicitly requires the user to inspect/import the new shared snapshot.
            expect(draft_b.locator("#resource-title")).to_have_value("E2E 多标签草稿-B-不得覆盖")
            expect(draft_b.locator("#resource-description")).to_have_value(
                "此表单必须在另一标签页保存后继续保留，不能静默覆盖。"
            )

            assert not page_errors, f"Unexpected Vue page errors: {page_errors}"
            assert not console_errors, f"Unexpected browser console errors: {console_errors}"
            assert not supabase_requests, f"Local multi-tab test unexpectedly contacted Supabase: {supabase_requests}"

            print(
                "PASS: real shared-profile multi-tab IndexedDB write, BroadcastChannel/storage freeze, "
                "unsaved form draft retention, missed-notification fingerprint CAS rejection, "
                "single committed row, legacy mirror parity and reload restoration."
            )
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
