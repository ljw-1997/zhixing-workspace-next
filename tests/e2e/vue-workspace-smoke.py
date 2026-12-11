#!/usr/bin/env python3
"""Browser smoke test for the Vue workspace using an isolated local profile."""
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


def main() -> None:
    wait_for_preview()
    page_errors = []
    console_errors = []
    failed_requests = []

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        context = browser.new_context(
            viewport={"width": 1440, "height": 1000},
        )
        page = context.new_page()
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        page.on("console", lambda message: console_errors.append(message.text) if message.type == "error" else None)
        page.on("requestfailed", lambda request: failed_requests.append(f"{request.method} {request.url}: {request.failure}"))

        try:
            page.goto(BASE_URL, wait_until="domcontentloaded")
            try:
                expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
                navigation = page.get_by_role("navigation", name="主导航")
                expect(navigation).to_be_visible(timeout=15000)
            except AssertionError:
                print(f"Vue app failed to mount. URL={page.url!r}; title={page.title()!r}")
                print("BODY:", page.locator("body").inner_text()[:4000])
                print("PAGE ERRORS:", page_errors)
                print("CONSOLE ERRORS:", console_errors)
                print("FAILED REQUESTS:", failed_requests)
                raise

            navigation.get_by_role("link", name="日常记录").click()
            expect(page.locator(".records-intro h2")).to_have_text("日常记录")

            page.locator(".records-intro button").click()
            dialog = page.get_by_role("dialog", name="新增日常记录")
            expect(dialog).to_be_visible()

            title = "E2E 日常记录 - 创建编辑撤销持久化"
            edited_title = "E2E 日常记录 - 已编辑"
            dialog.locator('input[placeholder="例如：梳理本周项目计划"]').fill(title)
            dialog.locator("textarea").nth(0).fill("用于验证 Vue 页面与 IndexedDB 的浏览器回归。")
            dialog.locator("textarea").nth(1).fill("刷新后仍应保留；删除后可以撤销。")
            dialog.get_by_role("button", name="保存记录").click()

            row = page.locator(".records-day-item").filter(has_text=title)
            expect(row).to_be_visible(timeout=10000)

            row.get_by_role("button", name="编辑记录").click()
            edit_dialog = page.get_by_role("dialog", name="编辑日常记录")
            expect(edit_dialog).to_be_visible()
            edit_dialog.locator('input[placeholder="例如：梳理本周项目计划"]').fill(edited_title)
            edit_dialog.get_by_role("button", name="保存记录").click()

            edited_row = page.locator(".records-day-item").filter(has_text=edited_title)
            expect(edited_row).to_be_visible(timeout=10000)
            expect(page.locator(".records-day-item").filter(has_text=title)).to_have_count(0)

            page.once("dialog", lambda dialog: dialog.accept())
            edited_row.get_by_role("button", name="删除记录").click()
            expect(page.locator(".records-day-item").filter(has_text=edited_title)).to_have_count(0)
            undo_panel = page.locator(".records-undo-toast")
            expect(undo_panel).to_be_visible()
            undo_panel.get_by_role("button", name="撤销").click()
            expect(page.locator(".records-day-item").filter(has_text=edited_title)).to_be_visible(timeout=10000)

            page.reload(wait_until="networkidle")
            expect(page.locator(".records-intro h2")).to_have_text("日常记录", timeout=10000)
            persisted_row = page.locator(".records-day-item").filter(has_text=edited_title)
            expect(persisted_row).to_be_visible(timeout=10000)

            # Verify the 10-second undo queue survives a full page reload.
            page.once("dialog", lambda dialog: dialog.accept())
            persisted_row.get_by_role("button", name="删除记录").click()
            expect(page.locator(".records-day-item").filter(has_text=edited_title)).to_have_count(0)
            expect(page.locator(".records-undo-toast")).to_be_visible()
            page.reload(wait_until="networkidle")
            expect(page.locator(".records-intro h2")).to_have_text("日常记录", timeout=10000)
            undo_panel = page.locator(".records-undo-toast")
            expect(undo_panel).to_be_visible(timeout=10000)
            undo_panel.get_by_role("button", name="撤销").click()
            persisted_row = page.locator(".records-day-item").filter(has_text=edited_title)
            expect(persisted_row).to_be_visible(timeout=10000)

            # Start a new delete window. Cancelling finalization must preserve Undo.
            page.once("dialog", lambda dialog: dialog.accept())
            persisted_row.get_by_role("button", name="删除记录").click()
            expect(page.locator(".records-day-item").filter(has_text=edited_title)).to_have_count(0)
            undo_panel = page.locator(".records-undo-toast")
            expect(undo_panel).to_be_visible()

            # Cancelling immediate finalization must preserve the undo snapshot.
            page.once("dialog", lambda dialog: dialog.dismiss())
            undo_panel.get_by_role("button", name="立即永久删除").click()
            expect(page.locator(".records-undo-toast")).to_be_visible()
            expect(page.locator(".records-day-item").filter(has_text=edited_title)).to_have_count(0)

            # Verify the still-live undo snapshot can still restore the deleted row.
            page.locator(".records-undo-toast").get_by_role("button", name="撤销").click()
            restored_row = page.locator(".records-day-item").filter(has_text=edited_title)
            expect(restored_row).to_be_visible(timeout=10000)

            # Delete once more, this time confirm finalization.
            page.once("dialog", lambda dialog: dialog.accept())
            restored_row.get_by_role("button", name="删除记录").click()
            expect(page.locator(".records-day-item").filter(has_text=edited_title)).to_have_count(0)
            expect(page.locator(".records-undo-toast")).to_be_visible()

            page.once("dialog", lambda dialog: dialog.accept())
            page.locator(".records-undo-toast").get_by_role("button", name="立即永久删除").click()
            expect(page.locator(".records-undo-toast")).to_have_count(0)
            page.reload(wait_until="networkidle")
            expect(page.locator(".records-day-item").filter(has_text=edited_title)).to_have_count(0)

            # Ledger: create a bookkeeper and one expense in the isolated local workspace.
            navigation.get_by_role("link", name="记账").click()
            expect(page.locator(".ledger-page .page-intro h2")).to_have_text("记账")

            manage = page.locator("details.ledger-manage")
            manage.locator("summary").click()
            people_section = page.locator(".ledger-manage-grid > section").nth(0)
            people_section.get_by_role("button", name="＋ 添加").click()
            person_dialog = page.get_by_role("dialog", name="新增记账人")
            expect(person_dialog).to_be_visible()
            person_name = "E2E 测试记账人"
            person_dialog.locator("input").fill(person_name)
            person_dialog.get_by_role("button", name="保存").click()
            expect(people_section).to_contain_text(person_name, timeout=10000)

            page.get_by_role("button", name="记支出").click()
            expense_dialog = page.get_by_role("dialog", name="记录支出")
            expect(expense_dialog).to_be_visible()
            expense_dialog.locator("select").nth(1).select_option(label=person_name)
            expense_dialog.locator('input[placeholder="0.00"]').fill("68.50")
            expense_title = "E2E 测试早餐支出"
            expense_dialog.locator('input[placeholder="例如：早餐、地铁、房租、工资"]').fill(expense_title)
            expense_dialog.get_by_role("button", name="保存").click()

            expense_row = page.locator(".ledger-table tbody tr").filter(has_text=expense_title)
            expect(expense_row).to_be_visible(timeout=10000)
            expect(expense_row).to_contain_text(person_name)
            expect(expense_row).to_contain_text("68.50")
            expect(page.locator(".ledger-page")).to_contain_text("1 笔支出")

            if page_errors:
                raise AssertionError("Unhandled browser page errors:\n" + "\n".join(page_errors))

            print("PASS: Vue daily records create/edit/delete-undo, immediate-finalize confirmation/cancellation, and IndexedDB persistence.")
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
