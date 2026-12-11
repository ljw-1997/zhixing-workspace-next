#!/usr/bin/env python3
"""Isolated Chromium acceptance for Vue global workspace search."""
import os
import time
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


BASE_URL = os.environ.get("ZHIXING_E2E_BASE_URL", "http://127.0.0.1:4173/")
SHARED_QUERY = "ZXGLOBAL2026SHARED"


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


def main() -> None:
    wait_for_preview()
    page_errors: list[str] = []
    supabase_requests: list[str] = []

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        page = context.new_page()
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        page.on(
            "request",
            lambda request: supabase_requests.append(request.url)
            if "supabase.co" in request.url.lower() or "supabase.com" in request.url.lower()
            else None,
        )

        try:
            page.goto(BASE_URL, wait_until="networkidle")
            expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
            navigation = page.get_by_role("navigation", name="主导航")
            expect(navigation).to_be_visible()

            # Seed one item in each searchable workspace collection through the real UI.
            record_title = "E2E Global Search · Daily Record"
            record_content = f"{SHARED_QUERY} ZXRECORD_CONTENT_ONLY"
            record_next = "ZXRECORD_NEXT_ONLY"
            navigation.get_by_role("link", name="日常记录").click()
            expect(page.locator(".records-intro h2")).to_have_text("日常记录")
            page.locator(".records-intro button").click()
            record_dialog = page.get_by_role("dialog", name="新增日常记录")
            expect(record_dialog).to_be_visible()
            record_dialog.locator('input[placeholder="例如：梳理本周项目计划"]').fill(record_title)
            record_dialog.locator("textarea").nth(0).fill(record_content)
            record_dialog.locator("textarea").nth(1).fill(record_next)
            record_dialog.get_by_role("button", name="保存记录").click()
            expect(page.locator(".records-day-item").filter(has_text=record_title)).to_be_visible(timeout=10000)

            resource_title = "E2E Global Search · Resource"
            resource_desc = f"{SHARED_QUERY} ZXRESOURCE_DESC_ONLY"
            resource_url = "https://example.com/zxresource-url-only"
            resource_tag = "ZXRESOURCE_TAG_ONLY"
            navigation.get_by_role("link", name="资源收藏").click()
            expect(page.locator(".resources-page .page-intro h2")).to_have_text("资源收藏")
            page.locator(".resources-page .page-intro button").click()
            resource_dialog = page.get_by_role("dialog", name="添加资源")
            expect(resource_dialog).to_be_visible()
            resource_dialog.locator("#resource-title").fill(resource_title)
            resource_dialog.locator("#resource-url").fill(resource_url)
            resource_dialog.locator("#resource-category").fill("ZXRESOURCE_CATEGORY_ONLY")
            resource_dialog.locator("#resource-tag").fill(resource_tag)
            resource_dialog.locator("#resource-description").fill(resource_desc)
            resource_dialog.get_by_role("button", name="保存资源").click()
            expect(page.locator(".resource-tile").filter(has_text=resource_title)).to_be_visible(timeout=10000)

            note_title = "E2E Global Search · Knowledge Note"
            note_category = "ZXNOTE_CATEGORY_ONLY"
            note_body = f"{SHARED_QUERY} ZXNOTE_BODY_ONLY"
            navigation.get_by_role("link", name="知识库").click()
            expect(page.locator(".knowledge-page .page-intro h2")).to_have_text("我的知识库")
            page.locator(".knowledge-page .page-intro button").click()
            note_dialog = page.get_by_role("dialog", name="新增知识卡片")
            expect(note_dialog).to_be_visible()
            note_dialog.locator(".knowledge-edit-form input").nth(0).fill(note_title)
            note_dialog.locator(".knowledge-edit-form input").nth(1).fill(note_category)
            editor = note_dialog.locator('.knowledge-editor-surface[role="textbox"]')
            editor.fill(note_body)
            note_dialog.get_by_role("button", name="保存知识卡片").click()
            expect(page.locator(".knowledge-card").filter(has_text=note_title)).to_be_visible(timeout=10000)

            # The top-bar search trims surrounding whitespace and matches case-insensitively.
            search_bar = page.locator(".app-global-search")
            search_input = search_bar.locator('input[aria-label="搜索整个工作区"]')

            def submit_search(query: str) -> None:
                search_input.fill(query)
                search_bar.get_by_role("button", name="搜索").click()
                expect(page.locator(".search-page")).to_be_visible(timeout=10000)

            submit_search(f"  {SHARED_QUERY.lower()}  ")
            expect(search_input).to_have_value(SHARED_QUERY.lower())
            expect(page.locator(".search-results-heading h3")).to_contain_text(SHARED_QUERY.lower())
            expect(page.locator(".search-results-heading .pill")).to_have_text("找到 3 项")
            results = page.locator(".workspace-search-result")
            expect(results).to_have_count(3)
            expect(results.nth(0)).to_contain_text(note_title)
            expect(results.nth(1)).to_contain_text(resource_title)
            expect(results.nth(2)).to_contain_text(record_title)
            assert "知识卡片" in results.nth(0).locator(".workspace-search-copy small").inner_text()
            assert "资源收藏" in results.nth(1).locator(".workspace-search-copy small").inner_text()
            assert "日常记录" in results.nth(2).locator(".workspace-search-copy small").inner_text()
            expect(results.nth(0).locator(".workspace-search-copy p")).to_contain_text(SHARED_QUERY)
            expect(results.nth(1).locator(".workspace-search-copy p")).to_contain_text(SHARED_QUERY)
            expect(results.nth(2).locator(".workspace-search-copy p")).to_contain_text(SHARED_QUERY)

            # Search each supported body/metadata field, including the Vue additions
            # for resource tags and record next steps.
            submit_search("ZXNOTE_BODY_ONLY")
            expect(page.locator(".workspace-search-result")).to_have_count(1)
            expect(page.locator(".workspace-search-result")).to_contain_text(note_title)

            submit_search(note_category.lower())
            expect(page.locator(".workspace-search-result")).to_have_count(1)
            expect(page.locator(".workspace-search-result")).to_contain_text(note_title)

            submit_search("zxresource_tag_only")
            expect(page.locator(".workspace-search-result")).to_have_count(1)
            expect(page.locator(".workspace-search-result")).to_contain_text(resource_title)

            submit_search("ZXRESOURCE-URL-ONLY")
            expect(page.locator(".workspace-search-result")).to_have_count(1)
            expect(page.locator(".workspace-search-result")).to_contain_text(resource_title)

            submit_search("zxrecord_next_only")
            expect(page.locator(".workspace-search-result")).to_have_count(1)
            expect(page.locator(".workspace-search-result")).to_contain_text(record_title)

            # No-result and cleared-query states are distinct and do not retain stale results.
            submit_search("ZXGLOBAL_NO_MATCH_987654")
            expect(page.locator(".search-results-heading .pill")).to_have_text("找到 0 项")
            expect(page.locator(".search-empty-state h3")).to_have_text("没有找到匹配内容")
            expect(page.locator(".workspace-search-result")).to_have_count(0)

            submit_search("")
            expect(page.locator(".search-empty-state h3")).to_have_text("输入关键词开始搜索")
            expect(page.locator(".workspace-search-result")).to_have_count(0)

            # Search result routes must open the exact entity, not merely its collection page.
            submit_search(SHARED_QUERY)
            page.locator(".workspace-search-result").filter(has_text=note_title).click()
            note_detail = page.get_by_role("dialog", name="知识卡片详情")
            expect(note_detail).to_be_visible(timeout=10000)
            expect(note_detail.locator(".knowledge-modal-head h2")).to_have_text(note_title)
            note_detail.locator('.knowledge-modal-head button[aria-label="关闭"]').click()

            submit_search(SHARED_QUERY)
            page.locator(".workspace-search-result").filter(has_text=resource_title).click()
            resource_detail = page.get_by_role("dialog", name="资源详情")
            expect(resource_detail).to_be_visible(timeout=10000)
            expect(resource_detail.locator(".resources-detail-section h3").first).to_have_text(resource_title)
            resource_detail.locator(".resources-dialog-actions").get_by_role("button", name="关闭", exact=True).click()

            submit_search(SHARED_QUERY)
            page.locator(".workspace-search-result").filter(has_text=record_title).click()
            record_detail = page.get_by_role("dialog", name="日常记录详情")
            expect(record_detail).to_be_visible(timeout=10000)
            expect(record_detail.locator(".records-detail-top h3")).to_have_text(record_title)
            record_detail.locator(".records-detail-actions").get_by_role("button", name="关闭", exact=True).click()

            # The local search index is rebuilt from the persisted workspace after reload.
            page.reload(wait_until="networkidle")
            expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
            submit_search(SHARED_QUERY)
            expect(page.locator(".workspace-search-result")).to_have_count(3)

            assert not page_errors, f"Unexpected browser errors: {page_errors}"
            assert not supabase_requests, f"Local E2E unexpectedly contacted Supabase: {supabase_requests}"
            print(
                "PASS: Vue global search trims/case-folds queries, searches knowledge/resources/records "
                "including rich text, category, resource tag/URL and record next steps; shows stable order, "
                "counts, empty/no-result states, opens each exact entity, and works after reload."
            )
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
