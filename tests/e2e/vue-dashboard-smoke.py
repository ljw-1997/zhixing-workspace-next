#!/usr/bin/env python3
"""Dashboard parity acceptance for recent content, summary metrics and quick actions."""
import re
import time
from datetime import date
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


BASE_URL = "http://127.0.0.1:4173/"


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


def create_record(page, title: str, domain: str, minutes: int, via_domain_card: bool = False) -> None:
    if via_domain_card:
        card = page.locator(".dashboard-domain-card").filter(has_text=domain)
        card.click()
    else:
        page.locator(".welcome-actions").get_by_role("link", name=re.compile("新增日常记录")).click()

    dialog = page.get_by_role("dialog", name="新增日常记录")
    expect(dialog).to_be_visible()
    expect(dialog.get_by_label("所属领域")).to_have_value(domain)
    dialog.locator('input[placeholder="例如：梳理本周项目计划"]').fill(title)
    dialog.locator('input[type="date"]').fill(date.today().isoformat())
    dialog.locator('input[type="number"]').fill(str(minutes))
    dialog.locator("textarea").nth(0).fill(f"{title} 的首页概览验收正文。")
    dialog.locator("textarea").nth(1).fill("验证首页最近动态可打开原记录。")
    dialog.get_by_role("button", name="保存记录").click()
    expect(dialog).to_have_count(0)
    expect(page.locator(".records-day-item").filter(has_text=title)).to_be_visible(timeout=10000)
    page.get_by_role("navigation", name="主导航").get_by_role("link", name="总览").click()
    expect(page.locator(".welcome-panel")).to_be_visible()


def create_note(page, title: str, body: str, quick_create: bool = False) -> None:
    if quick_create:
        page.locator(".welcome-actions").get_by_role("link", name=re.compile("新建知识卡片")).click()
    else:
        page.locator(".knowledge-page .page-intro button").click()
    dialog = page.get_by_role("dialog", name="新增知识卡片")
    expect(dialog).to_be_visible()
    dialog.locator(".knowledge-edit-form input").nth(0).fill(title)
    dialog.locator(".knowledge-edit-form input").nth(1).fill("首页验收")
    dialog.locator('.knowledge-editor-surface[role="textbox"]').fill(body)
    dialog.get_by_role("button", name="保存知识卡片").click()
    expect(dialog).to_have_count(0)
    expect(page.locator(".knowledge-card").filter(has_text=title)).to_be_visible(timeout=10000)


def create_resource(page, index: int) -> str:
    title = f"E2E 首页资源-{index}"
    page.locator(".resources-page .page-intro button").click()
    dialog = page.get_by_role("dialog", name="添加资源")
    expect(dialog).to_be_visible()
    dialog.locator("#resource-title").fill(title)
    dialog.locator("#resource-url").fill(f"https://example.com/dashboard-resource-{index}")
    dialog.locator("#resource-category").fill("首页测试")
    dialog.locator("#resource-tag").fill("Dashboard")
    dialog.locator("#resource-description").fill(f"{title} 的说明和用途。")
    dialog.get_by_role("button", name="保存资源").click()
    expect(dialog).to_have_count(0)
    expect(page.locator(".resource-tile").filter(has_text=title)).to_be_visible(timeout=10000)
    return title


def main() -> None:
    wait_for_preview()
    page_errors: list[str] = []
    supabase_requests: list[str] = []

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        context = browser.new_context(
            viewport={"width": 1440, "height": 1000},
            timezone_id="UTC",
        )
        page = context.new_page()
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        page.on(
            "request",
            lambda request: supabase_requests.append(request.url)
            if "supabase.co" in request.url else None,
        )

        try:
            page.goto(BASE_URL, wait_until="domcontentloaded")
            expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
            expect(page.locator(".welcome-panel h2")).to_contain_text("朋友")

            # Preserve the three legacy dashboard sections and their actionable empty states.
            expect(page.locator(".dashboard-recent-records")).to_contain_text("暂时还没有记录")
            expect(page.locator(".dashboard-recent-notes")).to_contain_text("让知识库从一张卡片开始")
            expect(page.locator(".dashboard-recent-resources")).to_contain_text("还没有收藏资源。")
            expect(page.locator(".welcome-actions").get_by_role("link", name=re.compile("新增日常记录"))).to_be_visible()
            expect(page.locator(".welcome-actions").get_by_role("link", name=re.compile("新建知识卡片"))).to_be_visible()

            # Dashboard shortcuts must open the correct creation forms.
            create_record(page, "E2E 首页学习记录", "学习", 30)
            create_record(page, "E2E 首页工作记录", "工作", 45, via_domain_card=True)
            create_record(page, "E2E 首页生活记录", "生活", 15, via_domain_card=True)

            # The home page aggregates the current workspace and each life-domain count.
            weekly = page.locator(".dashboard-weekly-strip article")
            expect(weekly.nth(0).locator("strong")).to_have_text("3")
            expect(weekly.nth(1)).to_contain_text("1.5")
            for domain in ("工作", "学习", "生活"):
                expect(page.locator(".dashboard-domain-card").filter(has_text=domain)).to_contain_text("本周 1 条")
            metrics = page.locator(".metric-card")
            expect(metrics).to_have_count(4)
            expect(metrics.nth(0).locator(".metric-count")).to_have_text("3")
            expect(metrics.nth(1).locator(".metric-count")).to_have_text("0")
            expect(metrics.nth(2).locator(".metric-count")).to_have_text("0")
            expect(metrics.nth(3).locator(".metric-count")).to_have_text("0")

            # A dashboard recent record opens that exact record in the daily-record module.
            latest_record = page.locator(".dashboard-record-link").first
            expect(latest_record).to_contain_text("E2E 首页生活记录")
            latest_record.click()
            record_detail = page.get_by_role("dialog", name="日常记录详情")
            expect(record_detail).to_be_visible()
            expect(record_detail).to_contain_text("E2E 首页生活记录")
            record_detail.locator(".records-detail-actions .button-secondary").click()
            page.get_by_role("navigation", name="主导航").get_by_role("link", name="总览").click()

            # Create four notes. The dashboard displays the three most recently updated/created notes.
            navigation = page.get_by_role("navigation", name="主导航")
            note_titles = [
                "E2E 首页知识卡片-一",
                "E2E 首页知识卡片-二",
                "E2E 首页知识卡片-三",
                "E2E 首页知识卡片-四",
            ]
            create_note(page, note_titles[0], f"{note_titles[0]} 的正文摘要，用于验证首页最近沉淀和卡片跳转。", quick_create=True)
            navigation.get_by_role("link", name="知识库").click()
            for title in note_titles[1:]:
                create_note(page, title, f"{title} 的正文摘要，用于验证首页最近沉淀和卡片跳转。")

            navigation.get_by_role("link", name="总览").click()
            note_rows = page.locator(".dashboard-recent-note")
            expect(note_rows).to_have_count(3)
            expect(note_rows.nth(0)).to_contain_text(note_titles[3])
            expect(note_rows.nth(1)).to_contain_text(note_titles[2])
            expect(note_rows.nth(2)).to_contain_text(note_titles[1])
            expect(note_rows.nth(0)).to_contain_text("正文摘要")
            expect(page.locator(".dashboard-weekly-strip article").nth(2).locator("strong")).to_have_text("4")
            expect(page.locator(".metric-card").nth(3).locator(".metric-count")).to_have_text("4")

            # A recent knowledge preview must open the exact note, not only the list page.
            note_rows.nth(0).click()
            note_detail = page.get_by_role("dialog", name="知识卡片详情")
            expect(note_detail).to_be_visible()
            expect(note_detail).to_contain_text(note_titles[3])
            note_detail.locator(".modal-close").click()
            navigation.get_by_role("link", name="总览").click()

            # Legacy dashboard shows the first three resources in stored collection order.
            navigation.get_by_role("link", name="资源收藏").click()
            resource_titles = [create_resource(page, index) for index in range(1, 5)]
            navigation.get_by_role("link", name="总览").click()
            resource_rows = page.locator(".dashboard-resource-row")
            expect(resource_rows).to_have_count(3)
            for index, title in enumerate(resource_titles[:3]):
                expect(resource_rows.nth(index)).to_contain_text(title)
            expect(resource_rows.filter(has_text=resource_titles[3])).to_have_count(0)
            expect(page.locator(".dashboard-weekly-strip article").nth(3).locator("strong")).to_have_text("4")
            expect(page.locator(".metric-card").nth(2).locator(".metric-count")).to_have_text("4")

            # A recent resource preview opens its detail modal for the selected resource.
            resource_rows.nth(0).click()
            resource_detail = page.get_by_role("dialog", name="资源详情")
            expect(resource_detail).to_be_visible()
            expect(resource_detail).to_contain_text(resource_titles[0])
            resource_detail.locator(".resources-dialog-close").click()
            navigation.get_by_role("link", name="总览").click()

            # Reload preserves all dashboard summaries and recent-content panels.
            page.reload(wait_until="networkidle")
            expect(page.locator(".welcome-panel")).to_be_visible(timeout=10000)
            expect(page.locator(".dashboard-record-link")).to_have_count(3)
            expect(page.locator(".dashboard-recent-note")).to_have_count(3)
            expect(page.locator(".dashboard-resource-row")).to_have_count(3)
            expect(page.locator(".dashboard-weekly-strip article").nth(0).locator("strong")).to_have_text("3")
            expect(page.locator(".dashboard-weekly-strip article").nth(2).locator("strong")).to_have_text("4")
            expect(page.locator(".dashboard-weekly-strip article").nth(3).locator("strong")).to_have_text("4")

            assert not page_errors, f"Unexpected Vue page errors: {page_errors}"
            assert not supabase_requests, f"Local dashboard E2E unexpectedly contacted Supabase: {supabase_requests}"
            print(
                "PASS: Vue dashboard empty states, quick-create actions, weekly/domain metrics, "
                "recent record/note/resource previews, exact detail navigation and IndexedDB persistence."
            )

        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
