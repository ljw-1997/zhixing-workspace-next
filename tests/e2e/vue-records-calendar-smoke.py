#!/usr/bin/env python3
"""Calendar, date selection, domain filtering and persistence acceptance for Vue records."""
import re
import time
from datetime import date, timedelta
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


def create_record(page, title: str, record_date: str, domain: str, minutes: int) -> None:
    page.locator(".records-intro").get_by_role("button", name=re.compile("新增记录")).click()
    dialog = page.get_by_role("dialog", name="新增日常记录")
    expect(dialog).to_be_visible()
    dialog.locator('input[placeholder="例如：梳理本周项目计划"]').fill(title)
    dialog.locator('input[type="date"]').fill(record_date)
    dialog.locator('input[type="number"]').fill(str(minutes))
    dialog.get_by_label("所属领域").select_option(label=domain)
    dialog.locator("textarea").nth(0).fill(f"{title} 的浏览器验收正文。")
    dialog.locator("textarea").nth(1).fill("用于验证日期、领域筛选及 IndexedDB 持久化。")
    dialog.get_by_role("button", name="保存记录").click()
    expect(dialog).to_have_count(0)
    expect(page.locator(".records-day-item").filter(has_text=title)).to_be_visible(timeout=10000)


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
        context = browser.new_context(
            viewport={"width": 1440, "height": 1000},
            timezone_id="UTC",
        )
        page = context.new_page()
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        page.on("console", lambda message: console_errors.append(message.text) if message.type == "error" else None)
        page.on("request", lambda request: supabase_requests.append(request.url) if "supabase.co" in request.url else None)

        try:
            page.goto(BASE_URL, wait_until="domcontentloaded")
            expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
            navigation = page.get_by_role("navigation", name="主导航")
            navigation.get_by_role("link", name="日常记录").click()
            expect(page.locator(".records-intro h2")).to_have_text("日常记录")

            today_text = page.evaluate("""() => {
              const now = new Date();
              return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
            }""")
            today = date.fromisoformat(today_text)
            other_current_month_day = today.replace(day=2 if today.day != 2 else 3)
            previous_month_first = (today.replace(day=1) - timedelta(days=1)).replace(day=1)

            suffix = today.strftime("%Y%m%d")
            previous_title = f"E2E 日历上月记录-{suffix}"
            work_title = f"E2E 日历工作记录-{suffix}"
            study_title = f"E2E 日历学习记录-{suffix}"
            life_title = f"E2E 日历生活记录-{suffix}"

            # Create data spanning the previous month and two days in the current month.
            create_record(page, previous_title, previous_month_first.isoformat(), "工作", 45)
            create_record(page, work_title, today.isoformat(), "工作", 60)
            create_record(page, study_title, today.isoformat(), "学习", 30)
            create_record(page, life_title, other_current_month_day.isoformat(), "生活", 15)

            date_input = page.get_by_label("选择日期")
            date_input.fill(today.isoformat())
            expect(page.locator(".records-day-item").filter(has_text=work_title)).to_be_visible()
            expect(page.locator(".records-day-item").filter(has_text=study_title)).to_be_visible()
            expect(page.locator(".records-day-item").filter(has_text=life_title)).to_have_count(0)
            expect(page.locator(".records-day-item")).to_have_count(2)

            stats = page.locator(".records-stats .records-stat")
            expect(stats.nth(0).locator("strong")).to_have_text("4")
            expect(stats.nth(1).locator("strong")).to_have_text("2 小时 30 分钟")
            expect(stats.nth(2).locator("strong")).to_have_text("3")

            # Domain filtering must affect calendar markers, selected-day rows and totals together.
            domain_filter = page.get_by_label("领域筛选")
            domain_filter.select_option(label="工作")
            expect(stats.nth(0).locator("strong")).to_have_text("2")
            expect(page.locator(".records-day-item").filter(has_text=work_title)).to_be_visible()
            expect(page.locator(".records-day-item").filter(has_text=study_title)).to_have_count(0)
            expect(page.locator(".records-day-item")).to_have_count(1)

            domain_filter.select_option(label="生活")
            expect(stats.nth(0).locator("strong")).to_have_text("1")
            expect(page.locator(".records-day-item")).to_have_count(0)
            other_date_cell = page.get_by_role(
                "button", name=f"{other_current_month_day.isoformat()}，1 条记录"
            )
            other_date_cell.click()
            expect(page.locator(".records-day-item").filter(has_text=life_title)).to_be_visible()
            expect(page.locator(".records-day-item")).to_have_count(1)

            # The date picker and calendar month navigation must locate the same saved records.
            domain_filter.select_option(label="全部")
            date_input.fill(today.isoformat())
            page.get_by_role("button", name="上一个月").click()
            expect(page.locator(".records-month-control strong")).to_contain_text(str(previous_month_first.year))
            previous_cell = page.get_by_role(
                "button", name=f"{previous_month_first.isoformat()}，1 条记录"
            )
            previous_cell.click()
            expect(page.locator(".records-day-item").filter(has_text=previous_title)).to_be_visible()
            expect(page.locator(".records-day-item")).to_have_count(1)

            page.get_by_role("button", name="下一个月").click()
            date_input = page.get_by_label("选择日期")
            date_input.fill(today.isoformat())
            expect(page.locator(".records-day-item").filter(has_text=work_title)).to_be_visible()
            expect(page.locator(".records-day-item").filter(has_text=study_title)).to_be_visible()

            # A full reload resets transient filters but must retain all records and their dates.
            page.reload(wait_until="networkidle")
            expect(page.locator(".records-intro h2")).to_have_text("日常记录", timeout=10000)
            expect(page.locator(".records-day-item").filter(has_text=work_title)).to_be_visible(timeout=10000)
            expect(page.locator(".records-day-item").filter(has_text=study_title)).to_be_visible(timeout=10000)
            expect(page.locator(".records-day-item")).to_have_count(2)
            expect(page.locator(".records-stats .records-stat").nth(0).locator("strong")).to_have_text("4")

            page.get_by_label("选择日期").fill(other_current_month_day.isoformat())
            expect(page.locator(".records-day-item").filter(has_text=life_title)).to_be_visible()
            page.get_by_label("选择日期").fill(previous_month_first.isoformat())
            expect(page.locator(".records-day-item").filter(has_text=previous_title)).to_be_visible()

            assert not page_errors, f"Unexpected Vue page errors: {page_errors}"
            assert not console_errors, f"Unexpected browser console errors: {console_errors}"
            assert not supabase_requests, f"Isolated local E2E must not call Supabase: {supabase_requests}"
            print("PASS: Vue records calendar, date picker, month navigation, domain filters, totals and IndexedDB persistence.")

        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
