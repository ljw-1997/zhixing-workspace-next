#!/usr/bin/env python3
"""Isolated Chromium acceptance for the Vue resource library migration."""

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
    navigation = page.get_by_role("navigation", name="主导航")
    navigation.get_by_role("link", name="资源收藏").click()
    expect(page.locator(".resources-page .page-intro h2")).to_have_text("资源收藏", timeout=10000)
    return page.locator(".resources-page")


def open_create_form(page):
    page.locator(".resources-page .page-intro").get_by_role("button", name="＋ 添加资源").click()
    dialog = page.get_by_role("dialog", name="添加资源")
    expect(dialog).to_be_visible()
    return dialog


def fill_resource_form(dialog, *, title: str, url: str, category: str, tag: str, description: str) -> None:
    dialog.locator("#resource-title").fill(title)
    dialog.locator("#resource-url").fill(url)
    dialog.locator("#resource-category").fill(category)
    dialog.locator("#resource-tag").fill(tag)
    dialog.locator("#resource-description").fill(description)


def create_resource(page, *, title: str, url: str, category: str, tag: str, description: str) -> None:
    dialog = open_create_form(page)
    fill_resource_form(
        dialog,
        title=title,
        url=url,
        category=category,
        tag=tag,
        description=description,
    )
    dialog.get_by_role("button", name="保存资源").click()
    expect(dialog).to_have_count(0)
    expect(page.locator(".resource-tile").filter(has_text=title)).to_be_visible(timeout=10000)


def summary_count(page, index: int, expected: str) -> None:
    expect(page.locator(".resources-summary article").nth(index).locator("strong")).to_have_text(expected)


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
            resources = open_resources(page)

            # Empty-state actions and aggregate counts are part of the migrated module.
            expect(resources.locator(".resources-empty")).to_contain_text("资源库还是空的")
            expect(resources.locator(".resources-empty").get_by_role("button", name="＋ 添加第一条资源")).to_be_visible()
            summary_count(page, 0, "0")
            summary_count(page, 1, "0")
            summary_count(page, 2, "0")

            # Canonical HTTP(S) URLs are stored normalized; URL credentials are never accepted.
            create_resource(
                page,
                title="E2E 资源-主文档",
                url=" HTTPS://Example.COM:443/docs ",
                category="工具与调试",
                tag="效率",
                description="覆盖 API 说明和调试指引。",
            )
            create_resource(
                page,
                title="E2E 资源-官方指南",
                url="https://docs.example.com/guide",
                category="官方文档",
                tag="开发",
                description="部署说明与官方参考。",
            )
            create_resource(
                page,
                title="E2E 资源-工作流程",
                url="https://example.com/workflow",
                category="工具与调试",
                tag="开发",
                description="团队工作流程与操作清单。",
            )
            summary_count(page, 0, "3")
            summary_count(page, 1, "2")
            summary_count(page, 2, "2")
            expect(page.locator(".resource-tile")).to_have_count(3)

            # A canonical duplicate and a credential-bearing URL must fail without
            # mutating the resource collection or closing the form.
            dialog = open_create_form(page)
            fill_resource_form(
                dialog,
                title="E2E 资源-重复项",
                url="https://EXAMPLE.com:443/docs",
                category="官方文档",
                tag="开发",
                description="此条不得保存。",
            )
            dialog.get_by_role("button", name="保存资源").click()
            expect(dialog.get_by_role("alert")).to_contain_text("这个链接已经收藏")
            expect(dialog).to_be_visible()
            expect(page.locator(".resource-tile")).to_have_count(3)

            dialog.locator("#resource-url").fill("https://user:pass@example.com/private")
            dialog.get_by_role("button", name="保存资源").click()
            expect(dialog.get_by_role("alert")).to_contain_text("不能在 URL 中嵌入用户名或密码")
            expect(page.locator(".resource-tile")).to_have_count(3)
            dialog.get_by_role("button", name="取消").click()
            expect(dialog).to_have_count(0)

            # Category, tag and full-text search compose as AND filters.
            category_group = page.get_by_role("group", name="按分类筛选")
            tag_group = page.get_by_role("group", name="按标签筛选")
            category_group.get_by_role("button", name="官方文档", exact=True).click()
            tag_group.get_by_role("button", name="开发", exact=True).click()
            search = page.get_by_role("searchbox", name="搜索资源")
            search.fill("部署")
            expect(page.locator(".resource-tile")).to_have_count(1)
            expect(page.locator(".resource-tile").first).to_contain_text("E2E 资源-官方指南")
            expect(resources.locator(".resources-result-row")).to_contain_text("1 条结果")

            # Search covers title, URL, category, tag and description.
            search.fill("example.com/workflow")
            expect(page.locator(".resource-tile")).to_have_count(0)
            expect(resources.locator(".resources-empty")).to_contain_text("没有找到匹配的资源")
            expect(resources.locator(".resources-empty").get_by_role("button", name="清除筛选")).to_be_visible()
            resources.locator(".resources-empty").get_by_role("button", name="清除筛选").click()
            expect(page.locator(".resource-tile")).to_have_count(3)

            for term, expected_title in [
                ("E2E 资源-主文档", "E2E 资源-主文档"),
                ("docs.example.com/guide", "E2E 资源-官方指南"),
                ("官方文档", "E2E 资源-官方指南"),
                ("团队工作流程", "E2E 资源-工作流程"),
                ("效率", "E2E 资源-主文档"),
            ]:
                search.fill(term)
                expect(page.locator(".resource-tile")).to_have_count(1)
                expect(page.locator(".resource-tile").first).to_contain_text(expected_title)
            search.fill("")
            expect(page.locator(".resource-tile")).to_have_count(3)

            # Detail and external-link surfaces expose only the normalized safe URL.
            main_tile = page.locator(".resource-tile").filter(has_text="E2E 资源-主文档")
            main_tile.locator(".resource-tile-main").click()
            detail = page.get_by_role("dialog", name="资源详情")
            expect(detail).to_be_visible()
            expect(detail).to_contain_text("覆盖 API 说明和调试指引。")
            detail_link = detail.locator(".resources-detail-url")
            expect(detail_link).to_have_attribute("href", "https://example.com/docs")
            expect(detail_link).to_have_attribute("target", "_blank")
            expect(detail_link).to_have_attribute("rel", "noopener noreferrer")
            created_label = detail.locator(".resources-detail-meta span").nth(2).inner_text()

            # Updating to another resource's URL is rejected. The original record
            # remains unchanged until a valid unique URL is submitted.
            detail.get_by_role("button", name="编辑资源").click()
            edit_dialog = page.get_by_role("dialog", name="编辑资源")
            expect(edit_dialog.locator("#resource-category")).to_have_value("工具与调试")
            edit_dialog.locator("#resource-title").fill("E2E 资源-主文档-已更新")
            edit_dialog.locator("#resource-url").fill("https://docs.example.com/guide")
            edit_dialog.get_by_role("button", name="保存修改").click()
            expect(edit_dialog.get_by_role("alert")).to_contain_text("另一条收藏已使用这个链接")
            expect(page.locator(".resource-tile")).to_have_count(3)

            edit_dialog.locator("#resource-url").fill("https://example.com/docs-v2")
            edit_dialog.locator("#resource-description").fill("更新后的 API 文档与调试步骤。")
            edit_dialog.get_by_role("button", name="保存修改").click()
            detail = page.get_by_role("dialog", name="资源详情")
            expect(detail).to_be_visible()
            expect(detail).to_contain_text("E2E 资源-主文档-已更新")
            expect(detail).to_contain_text("更新后的 API 文档与调试步骤。")
            expect(detail.locator(".resources-detail-meta span").nth(2)).to_have_text(created_label)
            expect(detail.locator(".resources-detail-url")).to_have_attribute(
                "href", "https://example.com/docs-v2"
            )
            detail.locator(".resources-dialog-close").click()
            expect(page.locator(".resource-tile").filter(has_text="E2E 资源-主文档-已更新")).to_be_visible()

            # Delete confirmation can be cancelled. Confirming deletion exposes
            # both Undo and explicit finalization; Undo restores the same record.
            workflow_tile = page.locator(".resource-tile").filter(has_text="E2E 资源-工作流程")
            workflow_tile.locator(".resource-tile-main").click()
            detail = page.get_by_role("dialog", name="资源详情")
            page.once("dialog", lambda browser_dialog: browser_dialog.dismiss())
            detail.get_by_role("button", name="删除资源").click()
            expect(detail).to_be_visible()
            expect(page.locator(".resource-tile")).to_have_count(3)

            page.once("dialog", lambda browser_dialog: browser_dialog.accept())
            detail.get_by_role("button", name="删除资源").click()
            expect(page.get_by_role("dialog", name="资源详情")).to_have_count(0)
            notice = page.locator('.resources-page .notice-panel[role="status"]')
            expect(notice).to_contain_text("已删除")
            expect(notice.get_by_role("button", name="撤销删除")).to_be_visible()
            expect(notice.get_by_role("button", name="立即永久删除")).to_be_visible()
            summary_count(page, 0, "2")

            notice.get_by_role("button", name="撤销删除").click()
            expect(page.locator(".resource-tile").filter(has_text="E2E 资源-工作流程")).to_be_visible()
            summary_count(page, 0, "3")

            # A second deletion followed by explicit finalization is irreversible,
            # while still requiring the browser's native confirmation.
            workflow_tile = page.locator(".resource-tile").filter(has_text="E2E 资源-工作流程")
            workflow_tile.locator(".resource-tile-main").click()
            detail = page.get_by_role("dialog", name="资源详情")
            page.once("dialog", lambda browser_dialog: browser_dialog.accept())
            detail.get_by_role("button", name="删除资源").click()
            notice = page.locator('.resources-page .notice-panel[role="status"]')
            expect(notice.get_by_role("button", name="立即永久删除")).to_be_visible()
            page.once("dialog", lambda browser_dialog: browser_dialog.accept())
            notice.get_by_role("button", name="立即永久删除").click()
            expect(notice).to_contain_text("已永久删除")
            expect(page.locator(".resource-tile").filter(has_text="E2E 资源-工作流程")).to_have_count(0)
            summary_count(page, 0, "2")

            # All surviving creates/edits/deletes must survive a complete reload.
            page.reload(wait_until="networkidle")
            expect(page.locator(".resources-page .page-intro h2")).to_have_text("资源收藏", timeout=10000)
            expect(page.locator(".resource-tile")).to_have_count(2)
            expect(page.locator(".resource-tile").filter(has_text="E2E 资源-主文档-已更新")).to_be_visible()
            expect(page.locator(".resource-tile").filter(has_text="E2E 资源-官方指南")).to_be_visible()
            expect(page.locator(".resource-tile").filter(has_text="E2E 资源-工作流程")).to_have_count(0)
            summary_count(page, 0, "2")
            summary_count(page, 1, "2")
            summary_count(page, 2, "2")

            assert not page_errors, f"Unexpected Vue page errors: {page_errors}"
            assert not console_errors, f"Unexpected browser console errors: {console_errors}"
            assert not supabase_requests, f"Isolated local E2E unexpectedly contacted Supabase: {supabase_requests}"
            print(
                "PASS: Vue resources empty state, normalized URL and duplicate rejection, "
                "category/tag/full-text filters, detail and safe external URL, edit validation, "
                "delete confirmation/undo/finalization and IndexedDB persistence."
            )
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
