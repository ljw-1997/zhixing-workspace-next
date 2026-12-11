#!/usr/bin/env python3
"""Browser smoke test for the Vue workspace using an isolated local profile."""
import binascii
import copy
import json
import os
import struct
import time
import zipfile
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



def start_recovery_profile(browser, damaged_raw: str, page_errors: list[str]):
    """Create a fresh local profile, then corrupt only its legacy mirror to enter Recovery mode."""
    context = browser.new_context(viewport={"width": 1440, "height": 1000})
    page = context.new_page()
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    page.goto(BASE_URL, wait_until="networkidle")
    expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
    page.evaluate(
        "(raw) => window.localStorage.setItem('embedded-lab-workspace-v1', raw)",
        damaged_raw,
    )
    page.reload(wait_until="networkidle")
    expect(page.locator(".recovery-page")).to_be_visible(timeout=15000)
    expect(page.locator("#recovery-title")).to_have_text("本地工作区无法安全读取")
    return context, page


def recovery_snapshot_contains(page, raw: str) -> bool:
    """Read (never mutate) the Dexie recovery object store to prove the damaged bytes remain."""
    return page.evaluate(
        """raw => new Promise((resolve, reject) => {
          const request = indexedDB.open('zhixing-workspace-next');
          request.onerror = () => reject(request.error || new Error('Unable to open recovery database'));
          request.onsuccess = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('recovery')) {
              db.close();
              resolve(false);
              return;
            }
            const tx = db.transaction('recovery', 'readonly');
            const rows = tx.objectStore('recovery').getAll();
            rows.onerror = () => { db.close(); reject(rows.error); };
            rows.onsuccess = () => {
              const found = rows.result.some(row => row && row.raw === raw);
              db.close();
              resolve(found);
            };
          };
        })""",
        raw,
    )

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

            # Ledger: cover reusable templates, immutable transaction snapshots,
            # income/expense totals, category/bookkeeper analytics and date/type filters.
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

            people_section.get_by_role("button", name="＋ 添加").click()
            second_person_dialog = page.get_by_role("dialog", name="新增记账人")
            second_person_name = "E2E 第二记账人"
            second_person_dialog.locator("input").fill(second_person_name)
            second_person_dialog.get_by_role("button", name="保存").click()
            expect(people_section).to_contain_text(second_person_name, timeout=10000)

            # Create a dedicated expense category and a template mapped to it.
            category_section = page.locator(".ledger-manage-grid > section").nth(2)
            category_section.get_by_role("button", name="＋ 添加").click()
            category_dialog = page.get_by_role("dialog", name="新增收支类别")
            category_name = "E2E 模板专用类别"
            category_dialog.locator("input").nth(0).fill(category_name)
            category_dialog.locator("select").nth(0).select_option("expense")
            category_dialog.locator('input[type="color"]').fill("#b97861")
            category_dialog.get_by_role("button", name="保存").click()
            expect(category_section).to_contain_text(category_name, timeout=10000)

            items_section = page.locator(".ledger-manage-grid > section").nth(1)
            items_section.get_by_role("button", name="＋ 添加").click()
            item_dialog = page.get_by_role("dialog", name="新增记账事项")
            template_name = "E2E 模板早餐"
            renamed_template_name = "E2E 模板早餐（已改名）"
            item_dialog.locator("input").fill(template_name)
            item_dialog.locator("select").nth(0).select_option("expense")
            item_dialog.locator("select").nth(1).select_option(label=category_name)
            item_dialog.get_by_role("button", name="保存").click()
            template_row = items_section.locator(".ledger-manage-row").filter(has_text=template_name)
            expect(template_row).to_be_visible(timeout=10000)
            expect(template_row).to_contain_text(category_name)

            # Reusing a template by entering its name must select the template's
            # configured category, not simply keep the first/default expense category.
            page.get_by_role("button", name="记支出").click()
            template_expense_dialog = page.get_by_role("dialog", name="记录支出")
            expect(template_expense_dialog).to_be_visible()
            template_expense_dialog.locator("select").nth(1).select_option(label=person_name)
            template_expense_dialog.locator('input[placeholder="0.00"]').fill("42.60")
            expense_title = template_name
            item_input = template_expense_dialog.locator(
                'input[placeholder="例如：早餐、地铁、房租、工资"]'
            )
            item_input.fill(template_name)
            item_input.press("Tab")
            chosen_category = template_expense_dialog.locator("select").nth(2).locator(
                "option:checked"
            ).text_content()
            assert chosen_category.strip() == category_name, (
                "Selecting a saved ledger item template must apply its default category."
            )
            template_expense_dialog.get_by_role("button", name="保存").click()

            template_expense_row = page.locator(".ledger-table tbody tr").filter(has_text=expense_title)
            expect(template_expense_row).to_be_visible(timeout=10000)
            expect(template_expense_row).to_contain_text(person_name)
            expect(template_expense_row).to_contain_text(category_name)
            expect(template_expense_row).to_contain_text("42.60")

            # Rename and delete the reusable template. Existing transaction
            # item/category names are historical snapshots and must not be rewritten.
            template_row.get_by_role("button", name="编辑").click()
            edit_item_dialog = page.get_by_role("dialog", name="编辑记账事项")
            edit_item_dialog.locator("input").fill(renamed_template_name)
            edit_item_dialog.get_by_role("button", name="保存").click()
            renamed_template_row = items_section.locator(".ledger-manage-row").filter(
                has_text=renamed_template_name
            )
            expect(renamed_template_row).to_be_visible(timeout=10000)
            expect(template_expense_row).to_contain_text(template_name)
            expect(template_expense_row).to_contain_text(category_name)
            expect(template_expense_row).not_to_contain_text(renamed_template_name)

            page.once("dialog", lambda dialog: dialog.accept())
            renamed_template_row.get_by_role("button", name="删除").click()
            expect(
                items_section.locator(".ledger-manage-row").filter(has_text=renamed_template_name)
            ).to_have_count(0, timeout=10000)
            expect(template_expense_row).to_be_visible()
            expect(template_expense_row).to_contain_text(template_name)
            expect(template_expense_row).to_contain_text(category_name)

            # Add a second expense for the other bookkeeper and a base expense.
            expense_title = "E2E 测试早餐支出"
            page.get_by_role("button", name="记支出").click()
            expense_dialog = page.get_by_role("dialog", name="记录支出")
            expense_dialog.locator("select").nth(1).select_option(label=person_name)
            expense_dialog.locator('input[placeholder="0.00"]').fill("68.50")
            expense_dialog.locator('input[placeholder="例如：早餐、地铁、房租、工资"]').fill(expense_title)
            expense_dialog.get_by_role("button", name="保存").click()
            expense_row = page.locator(".ledger-table tbody tr").filter(has_text=expense_title)
            expect(expense_row).to_be_visible(timeout=10000)
            expect(expense_row).to_contain_text(person_name)
            expect(expense_row).to_contain_text("68.50")

            page.get_by_role("button", name="记收入").click()
            income_dialog = page.get_by_role("dialog", name="记录收入")
            income_dialog.locator("select").nth(1).select_option(label=person_name)
            income_dialog.locator('input[placeholder="0.00"]').fill("300.00")
            income_title = "E2E 测试工资收入"
            income_dialog.locator('input[placeholder="例如：早餐、地铁、房租、工资"]').fill(income_title)
            income_dialog.get_by_role("button", name="保存").click()
            income_row = page.locator(".ledger-table tbody tr").filter(has_text=income_title)
            expect(income_row).to_be_visible(timeout=10000)
            expect(income_row).to_contain_text(person_name)
            expect(income_row).to_contain_text("300.00")

            page.get_by_role("button", name="记支出").click()
            second_expense_dialog = page.get_by_role("dialog", name="记录支出")
            second_expense_dialog.locator("select").nth(1).select_option(label=second_person_name)
            second_expense_dialog.locator('input[placeholder="0.00"]').fill("20.00")
            second_expense_title = "E2E 第二记账人交通支出"
            second_expense_dialog.locator(
                'input[placeholder="例如：早餐、地铁、房租、工资"]'
            ).fill(second_expense_title)
            second_expense_dialog.get_by_role("button", name="保存").click()
            second_expense_row = page.locator(".ledger-table tbody tr").filter(
                has_text=second_expense_title
            )
            expect(second_expense_row).to_be_visible(timeout=10000)
            expect(second_expense_row).to_contain_text(second_person_name)
            expect(second_expense_row).to_contain_text("20.00")

            # Add a transaction four calendar months back. It must be excluded
            # from month/quarter totals but included in all-time statistics.
            older_date = page.evaluate("""() => {
              const date = new Date();
              date.setDate(1);
              date.setMonth(date.getMonth() - 4);
              return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-01`;
            }""")
            page.get_by_role("button", name="记支出").click()
            older_expense_dialog = page.get_by_role("dialog", name="记录支出")
            older_expense_dialog.locator("select").nth(1).select_option(label=person_name)
            older_expense_dialog.locator('input[type="date"]').fill(older_date)
            older_expense_dialog.locator('input[placeholder="0.00"]').fill("15.00")
            older_expense_title = "E2E 超出三个月历史支出"
            older_expense_dialog.locator(
                'input[placeholder="例如：早餐、地铁、房租、工资"]'
            ).fill(older_expense_title)
            older_expense_dialog.get_by_role("button", name="保存").click()
            expect(
                page.locator(".ledger-table tbody tr").filter(has_text=older_expense_title)
            ).to_have_count(0)
            expect(page.locator(".ledger-summary-grid article").nth(3)).to_contain_text("4")

            summary_cards = page.locator(".ledger-summary-grid article")
            expect(summary_cards).to_have_count(4)
            expect(summary_cards.nth(0)).to_contain_text("¥300.00")
            expect(summary_cards.nth(1)).to_contain_text("¥131.10")
            expect(summary_cards.nth(2)).to_contain_text("¥168.90")
            expect(summary_cards.nth(3)).to_contain_text("4")
            custom_category_stat = page.locator(".ledger-distribution-row").filter(
                has_text=category_name
            )
            expect(custom_category_stat).to_contain_text("¥42.60")
            expect(custom_category_stat).to_contain_text("1 笔")
            first_person_stat = page.locator(".ledger-people > button").filter(has_text=person_name)
            expect(first_person_stat).to_contain_text("2 笔")
            expect(first_person_stat).to_contain_text("¥111.10")
            second_person_stat = page.locator(".ledger-people > button").filter(
                has_text=second_person_name
            )
            expect(second_person_stat).to_contain_text("1 笔")
            expect(second_person_stat).to_contain_text("¥20.00")

            # Quarter excludes the older transaction; all-time includes it.
            time_filters = page.locator(".ledger-filters > div").nth(0)
            time_filters.get_by_role("button", name="近三个月").click()
            expect(summary_cards.nth(3)).to_contain_text("4")
            expect(
                page.locator(".ledger-table tbody tr").filter(has_text=older_expense_title)
            ).to_have_count(0)

            time_filters.get_by_role("button", name="全部时间").click()
            expect(summary_cards.nth(0)).to_contain_text("¥300.00")
            expect(summary_cards.nth(1)).to_contain_text("¥146.10")
            expect(summary_cards.nth(2)).to_contain_text("¥153.90")
            expect(summary_cards.nth(3)).to_contain_text("5")
            expect(
                page.locator(".ledger-table tbody tr").filter(has_text=older_expense_title)
            ).to_be_visible(timeout=10000)
            expect(page.locator(".ledger-trend")).to_contain_text("¥131.10")

            # Type filters must recalculate the summary and category breakdown.
            type_filters = page.locator(".ledger-filters > div").nth(1)
            type_filters.get_by_role("button", name="收入").click()
            expect(summary_cards).to_have_count(2)
            expect(summary_cards.nth(0)).to_contain_text("¥300.00")
            expect(summary_cards.nth(0)).to_contain_text("1 笔收入")
            expect(summary_cards.nth(1)).to_contain_text("1")
            expect(income_row).to_be_visible()
            expect(template_expense_row).to_have_count(0)

            type_filters.get_by_role("button", name="支出").click()
            expect(summary_cards.nth(0)).to_contain_text("¥146.10")
            expect(summary_cards.nth(0)).to_contain_text("4 笔支出")
            expect(summary_cards.nth(1)).to_contain_text("4")
            expect(custom_category_stat).to_contain_text("¥42.60")
            expect(income_row).to_have_count(0)

            # Bookkeeper filtering changes both the totals and contribution view.
            type_filters.get_by_role("button", name="全部").click()
            person_filters = page.locator(".ledger-filters > div").nth(2)
            person_filters.get_by_role("button", name=person_name).click()
            expect(summary_cards.nth(0)).to_contain_text("¥300.00")
            expect(summary_cards.nth(1)).to_contain_text("¥126.10")
            expect(summary_cards.nth(2)).to_contain_text("¥173.90")
            expect(summary_cards.nth(3)).to_contain_text("4")
            person_filters.get_by_role("button", name=second_person_name).click()
            expect(summary_cards.nth(0)).to_contain_text("¥0.00")
            expect(summary_cards.nth(1)).to_contain_text("¥20.00")
            expect(summary_cards.nth(2)).to_contain_text("-¥20.00")
            expect(summary_cards.nth(3)).to_contain_text("1")
            expect(second_expense_row).to_be_visible()
            person_filters.get_by_role("button", name="全部记账人").click()
            expect(summary_cards.nth(3)).to_contain_text("5")

            page.reload(wait_until="networkidle")
            expect(page.locator(".ledger-page .page-intro h2")).to_have_text("记账", timeout=10000)
            expect(page.locator(".ledger-summary-grid article").nth(0)).to_contain_text("¥300.00")
            expect(page.locator(".ledger-summary-grid article").nth(1)).to_contain_text("¥131.10")
            persisted_template_transaction = page.locator(".ledger-table tbody tr").filter(
                has_text=template_name
            )
            expect(persisted_template_transaction).to_be_visible(timeout=10000)
            expect(persisted_template_transaction).to_contain_text(category_name)
            expect(page.locator(".ledger-table tbody tr").filter(has_text=older_expense_title)).to_have_count(0)

            manage = page.locator("details.ledger-manage")
            manage.locator("summary").click()
            items_section = page.locator(".ledger-manage-grid > section").nth(1)
            expect(
                items_section.locator(".ledger-manage-row").filter(has_text=renamed_template_name)
            ).to_have_count(0)
            expect(
                items_section.locator(".ledger-manage-row").filter(has_text=template_name)
            ).to_have_count(0)


            # Resources: verify create/edit, URL validation and duplicate rejection,
            # combined category/tag/search filters, and delete/undo in the isolated workspace.
            navigation.get_by_role("link", name="资源收藏").click()
            expect(page.locator(".resources-page .page-intro h2")).to_have_text("资源收藏")

            resource_title = "E2E 资源 - 文档指南"
            edited_resource_title = "E2E 资源 - 已编辑指南"
            page.locator(".resources-page .page-intro button").click()
            resource_dialog = page.get_by_role("dialog", name="添加资源")
            expect(resource_dialog).to_be_visible()
            resource_dialog.locator("#resource-title").fill(resource_title)
            resource_dialog.locator("#resource-url").fill("https://example.com/e2e-resource")
            resource_dialog.locator("#resource-category").fill("资料与教程")
            resource_dialog.locator("#resource-tag").fill("开发")
            resource_dialog.locator("#resource-description").fill("用于验证资源收藏创建、编辑和检索。")
            resource_dialog.get_by_role("button", name="保存资源").click()
            resource_a = page.locator(".resource-tile").filter(has_text=resource_title)
            expect(resource_a).to_be_visible(timeout=10000)

            second_resource_title = "E2E 资源 - Vite 指南"
            page.locator(".resources-page .page-intro button").click()
            second_dialog = page.get_by_role("dialog", name="添加资源")
            second_dialog.locator("#resource-title").fill(second_resource_title)
            second_dialog.locator("#resource-url").fill("https://vite.dev/guide")
            second_dialog.locator("#resource-category").fill("工作工具")
            second_dialog.locator("#resource-tag").fill("前端")
            second_dialog.locator("#resource-description").fill("用于验证多资源分类与标签筛选。")
            second_dialog.get_by_role("button", name="保存资源").click()
            resource_b = page.locator(".resource-tile").filter(has_text=second_resource_title)
            expect(resource_b).to_be_visible(timeout=10000)

            # Editing the current URL must not be treated as a duplicate of itself.
            resource_a.get_by_role("button", name=f"编辑资源：{resource_title}").click()
            edit_resource_dialog = page.get_by_role("dialog", name="编辑资源")
            expect(edit_resource_dialog).to_be_visible()
            edit_resource_dialog.locator("#resource-title").fill(edited_resource_title)
            edit_resource_dialog.locator("#resource-description").fill("编辑已保存，原链接保持不变。")
            edit_resource_dialog.get_by_role("button", name="保存修改").click()
            expect(page.get_by_role("dialog", name="资源详情")).to_be_visible(timeout=10000)
            page.locator(".resources-dialog-close").click()
            resource_a = page.locator(".resource-tile").filter(has_text=edited_resource_title)
            expect(resource_a).to_be_visible(timeout=10000)
            expect(page.locator(".resource-tile").filter(has_text=resource_title)).to_have_count(0)

            # Canonically equivalent URL (uppercase host/default port) is rejected.
            page.locator(".resources-page .page-intro button").click()
            duplicate_dialog = page.get_by_role("dialog", name="添加资源")
            duplicate_dialog.locator("#resource-title").fill("E2E 资源 - 重复链接")
            duplicate_dialog.locator("#resource-url").fill("HTTPS://EXAMPLE.COM:443/e2e-resource")
            duplicate_dialog.get_by_role("button", name="保存资源").click()
            expect(duplicate_dialog.get_by_role("alert")).to_contain_text("这个链接已经收藏")
            duplicate_dialog.get_by_role("button", name="取消").click()
            expect(page.locator(".resource-tile").filter(has_text=edited_resource_title)).to_be_visible()

            # Non-HTTP(S) URLs are rejected by the domain validation boundary.
            page.locator(".resources-page .page-intro button").click()
            invalid_dialog = page.get_by_role("dialog", name="添加资源")
            invalid_dialog.locator("#resource-title").fill("E2E 资源 - 非 HTTP 链接")
            invalid_dialog.locator("#resource-url").fill("ftp://example.com/not-supported")
            invalid_dialog.get_by_role("button", name="保存资源").click()
            expect(invalid_dialog.get_by_role("alert")).to_contain_text("只允许使用 HTTP 或 HTTPS")
            invalid_dialog.get_by_role("button", name="取消").click()

            # Category and tag facets, followed by full-text search.
            category_filter = page.get_by_role("group", name="按分类筛选")
            category_filter.get_by_role("button", name="资料与教程", exact=True).click()
            expect(page.locator(".resource-tile").filter(has_text=edited_resource_title)).to_be_visible()
            expect(page.locator(".resource-tile").filter(has_text=second_resource_title)).to_have_count(0)
            page.get_by_role("group", name="按标签筛选").get_by_role("button", name="开发", exact=True).click()
            expect(page.locator(".resource-tile").filter(has_text=edited_resource_title)).to_be_visible()
            expect(page.locator(".resource-tile").filter(has_text=second_resource_title)).to_have_count(0)
            page.locator(".resources-result-row .text-link").click()
            resource_search = page.locator('input[aria-label="搜索资源"]')
            resource_search.fill("已编辑指南")
            expect(page.locator(".resource-tile").filter(has_text=edited_resource_title)).to_be_visible()
            expect(page.locator(".resource-tile").filter(has_text=second_resource_title)).to_have_count(0)
            resource_search.fill("")

            # Delete from the detail view and restore using the 10-second undo action.
            resource_a = page.locator(".resource-tile").filter(has_text=edited_resource_title)
            resource_a.locator(".resource-tile-main").click()
            resource_detail = page.get_by_role("dialog", name="资源详情")
            expect(resource_detail).to_be_visible()
            page.once("dialog", lambda dialog: dialog.accept())
            resource_detail.get_by_role("button", name="删除资源").click()
            expect(page.locator(".resource-tile").filter(has_text=edited_resource_title)).to_have_count(0)
            resource_notice = page.locator('.resources-page .notice-panel[role="status"]')
            expect(resource_notice).to_be_visible()
            resource_notice.get_by_role("button", name="撤销删除").click()
            expect(page.locator(".resource-tile").filter(has_text=edited_resource_title)).to_be_visible(timeout=10000)

            # Knowledge: verify creating/editing rich-text notes, category/search filters,
            # persisted formatting, and delete/undo without touching remote media services.
            navigation.get_by_role("link", name="知识库").click()
            expect(page.locator(".knowledge-page .page-intro h2")).to_have_text("我的知识库")

            knowledge_title = "E2E 知识卡片 - 项目复盘"
            edited_knowledge_title = "E2E 知识卡片 - 已更新复盘"
            knowledge_category = "E2E 测试分类"
            knowledge_body = "知识库 E2E 正文：验证富文本格式和本地保存。"
            page.locator(".knowledge-page .page-intro button").click()
            knowledge_dialog = page.get_by_role("dialog", name="新增知识卡片")
            expect(knowledge_dialog).to_be_visible()
            knowledge_dialog.locator(".knowledge-edit-form input").nth(0).fill(knowledge_title)
            knowledge_dialog.locator(".knowledge-edit-form input").nth(1).fill(knowledge_category)
            knowledge_editor = knowledge_dialog.locator('.knowledge-editor-surface[role="textbox"]')
            knowledge_editor.fill(knowledge_body)
            knowledge_editor.press("Control+A")
            knowledge_dialog.get_by_role("button", name="加粗").click()
            expect(knowledge_editor.locator("strong")).to_contain_text(knowledge_body)

            # Invalid SVG content must be rejected before it can become an embedded image.
            knowledge_editor.press("Control+End")
            image_input = knowledge_dialog.locator('input[type="file"]').nth(0)
            image_input.set_input_files({
                "name": "e2e-invalid-image.svg",
                "mimeType": "image/svg+xml",
                "buffer": b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
            })
            expect(knowledge_dialog.get_by_role("alert")).to_contain_text("SVG 等可执行内容不能作为图片内嵌", timeout=10000)
            expect(knowledge_dialog.locator(".knowledge-image-node")).to_have_count(0)

            # Valid images and ordinary text attachments use the unauthenticated local IndexedDB path.
            image_input.set_input_files({
                "name": "e2e-knowledge-image.png",
                "mimeType": "image/png",
                "buffer": tiny_png(),
            })
            knowledge_image = knowledge_dialog.locator(".knowledge-image-node img")
            expect(knowledge_image).to_be_visible(timeout=10000)

            attachment_input = knowledge_dialog.locator('input[type="file"]').nth(1)
            attachment_bytes = b"Knowledge media browser smoke attachment" + bytes([10]) + b"Local IndexedDB persistence." + bytes([10])
            attachment_input.set_input_files({
                "name": "e2e-knowledge-attachment.txt",
                "mimeType": "text/plain",
                "buffer": attachment_bytes,
            })
            knowledge_attachment = knowledge_dialog.locator(".knowledge-attachment-node")
            expect(knowledge_attachment).to_be_visible(timeout=10000)
            knowledge_dialog.get_by_role("button", name="保存知识卡片").click()

            knowledge_card = page.locator(".knowledge-card").filter(has_text=knowledge_title)
            expect(knowledge_card).to_be_visible(timeout=10000)
            expect(knowledge_card).to_contain_text(knowledge_category)

            # Category and full-text search use the saved note metadata and excerpt.
            knowledge_categories = page.get_by_role("group", name="知识卡片分类筛选")
            knowledge_categories.get_by_role("button").filter(has_text=knowledge_category).click()
            expect(knowledge_card).to_be_visible()
            page.locator('input[aria-label="搜索知识卡片"]').fill("富文本格式")
            expect(knowledge_card).to_be_visible()
            page.locator('input[aria-label="搜索知识卡片"]').fill("")

            # Confirm the saved detail renders rich text, not only the card excerpt.
            knowledge_card.locator(".knowledge-card-open").click()
            knowledge_detail = page.get_by_role("dialog", name="知识卡片详情")
            expect(knowledge_detail).to_be_visible()
            detail_editor = knowledge_detail.locator(".knowledge-detail-body .knowledge-editor-surface")
            expect(detail_editor.locator("strong")).to_contain_text(knowledge_body)
            knowledge_detail.locator(".knowledge-detail-actions .button-secondary").click()

            # Edit only metadata; the expected-note snapshot must preserve formatted content.
            knowledge_card = page.locator(".knowledge-card").filter(has_text=knowledge_title)
            knowledge_card.locator(".knowledge-card-actions").get_by_role("button", name="编辑").click()
            edit_knowledge_dialog = page.get_by_role("dialog", name="编辑知识卡片")
            expect(edit_knowledge_dialog).to_be_visible()
            edit_knowledge_dialog.locator(".knowledge-edit-form input").nth(0).fill(edited_knowledge_title)
            edit_knowledge_dialog.get_by_role("button", name="保存知识卡片").click()
            knowledge_card = page.locator(".knowledge-card").filter(has_text=edited_knowledge_title)
            expect(knowledge_card).to_be_visible(timeout=10000)
            expect(page.locator(".knowledge-card").filter(has_text=knowledge_title)).to_have_count(0)

            # Full reload must preserve the edited note and rich-text markup in IndexedDB.
            page.reload(wait_until="networkidle")
            expect(page.locator(".knowledge-page .page-intro h2")).to_have_text("我的知识库", timeout=10000)
            knowledge_card = page.locator(".knowledge-card").filter(has_text=edited_knowledge_title)
            expect(knowledge_card).to_be_visible(timeout=10000)
            knowledge_card.locator(".knowledge-card-open").click()
            knowledge_detail = page.get_by_role("dialog", name="知识卡片详情")
            detail_editor = knowledge_detail.locator(".knowledge-detail-body .knowledge-editor-surface")
            expect(detail_editor.locator("strong")).to_contain_text(knowledge_body)
            persisted_image = detail_editor.locator(".knowledge-image-node img")
            expect(persisted_image).to_be_visible(timeout=10000)
            page.wait_for_function(
                "() => { const image = document.querySelector('.knowledge-detail-body .knowledge-image-node img'); return Boolean(image && image.complete && image.naturalWidth > 0); }",
                timeout=10000,
            )
            persisted_attachment = detail_editor.locator(".knowledge-attachment-node")
            expect(persisted_attachment).to_be_visible(timeout=10000)
            with page.expect_download(timeout=10000) as download_info:
                persisted_attachment.click()
            attachment_download = download_info.value
            assert attachment_download.suggested_filename == "e2e-knowledge-attachment.txt"
            with open(attachment_download.path(), "rb") as downloaded_file:
                assert downloaded_file.read() == attachment_bytes

            page.once("dialog", lambda dialog: dialog.accept())
            knowledge_detail.get_by_role("button", name="删除卡片").click()
            expect(page.locator(".knowledge-card").filter(has_text=edited_knowledge_title)).to_have_count(0)
            knowledge_undo = page.locator(".knowledge-undo-panel")
            expect(knowledge_undo).to_be_visible()
            knowledge_undo.get_by_role("button", name="撤销删除").click()
            restored_knowledge_card = page.locator(".knowledge-card").filter(has_text=edited_knowledge_title)
            expect(restored_knowledge_card).to_be_visible(timeout=10000)
            restored_knowledge_card.locator(".knowledge-card-open").click()
            restored_knowledge_detail = page.get_by_role("dialog", name="知识卡片详情")
            restored_media_editor = restored_knowledge_detail.locator(".knowledge-detail-body .knowledge-editor-surface")
            expect(restored_media_editor.locator(".knowledge-image-node img")).to_be_visible(timeout=10000)
            page.wait_for_function(
                "() => { const image = document.querySelector('.knowledge-detail-body .knowledge-image-node img'); return Boolean(image && image.complete && image.naturalWidth > 0); }",
                timeout=10000,
            )
            expect(restored_media_editor.locator(".knowledge-attachment-node")).to_be_visible(timeout=10000)
            restored_knowledge_detail.locator(".knowledge-detail-actions .button-secondary").click()

            # JSON backup is a structure-only V5 export. Verify the downloaded payload,
            # reject malformed JSON without mutating the current workspace, and round-trip
            # a valid backup while preserving references to the already-local media blobs.
            navigation.get_by_role("link", name="设置与数据").click()
            settings_page = page.locator(".settings-page")
            expect(settings_page).to_be_visible()
            workspace_panel = settings_page.locator(".panel").filter(has_text="本地工作区")
            profile_input = workspace_panel.locator('input[autocomplete="nickname"]')
            original_profile_name = profile_input.input_value()
            json_file_input = workspace_panel.locator('input[type="file"][accept="application/json,.json"]')

            with page.expect_download(timeout=10000) as json_download_info:
                settings_page.get_by_role("button", name="导出 JSON 备份").click()
            json_download = json_download_info.value
            assert json_download.suggested_filename.endswith(".json")
            with open(json_download.path(), "r", encoding="utf-8") as exported_file:
                json_backup = json.load(exported_file)

            assert json_backup["app"] == "zhixing-workspace"
            assert json_backup["version"] == 5
            assert json_backup["state"]["version"] == 5
            exported_note = next(
                note for note in json_backup["state"]["notes"]
                if note["title"] == edited_knowledge_title
            )
            exported_note_html = exported_note["content"]
            assert "indexeddb-media://" in exported_note_html
            assert "e2e-knowledge-image.png" in exported_note_html
            assert "e2e-knowledge-attachment.txt" in exported_note_html
            assert "media" not in json_backup, "JSON must not claim to contain media binary payloads."

            # Invalid JSON is rejected before the existing workspace is replaced.
            page.once("dialog", lambda dialog: dialog.accept())
            json_file_input.set_input_files({
                "name": "e2e-invalid-backup.json",
                "mimeType": "application/json",
                "buffer": b"{ this is not valid JSON",
            })
            expect(settings_page.locator('.error-panel[role="alert"]')).to_contain_text(
                "备份文件不是有效的 JSON", timeout=10000
            )
            expect(profile_input).to_have_value(original_profile_name)

            # Change one harmless preference in the downloaded backup so the test
            # proves the import actually applied the file rather than retaining current memory.
            json_backup["state"]["profileName"] = "E2E JSON 恢复称呼"
            valid_backup_bytes = json.dumps(json_backup, ensure_ascii=False).encode("utf-8")
            page.once("dialog", lambda dialog: dialog.accept())
            json_file_input.set_input_files({
                "name": "e2e-valid-backup.json",
                "mimeType": "application/json",
                "buffer": valid_backup_bytes,
            })
            expect(settings_page.locator('.notice-panel[role="status"]')).to_contain_text(
                "JSON 数据已导入并通过 Schema v5 校验", timeout=10000
            )
            expect(profile_input).to_have_value("E2E JSON 恢复称呼")

            # A reload must read the imported V5 snapshot, and existing media refs
            # must still resolve from this same local IndexedDB media repository.
            page.reload(wait_until="networkidle")
            settings_page = page.locator(".settings-page")
            workspace_panel = settings_page.locator(".panel").filter(has_text="本地工作区")
            expect(workspace_panel.locator('input[autocomplete="nickname"]')).to_have_value(
                "E2E JSON 恢复称呼", timeout=10000
            )
            navigation.get_by_role("link", name="知识库").click()
            imported_knowledge_card = page.locator(".knowledge-card").filter(has_text=edited_knowledge_title)
            expect(imported_knowledge_card).to_be_visible(timeout=10000)
            imported_knowledge_card.locator(".knowledge-card-open").click()
            imported_knowledge_detail = page.get_by_role("dialog", name="知识卡片详情")
            imported_media_editor = imported_knowledge_detail.locator(".knowledge-detail-body .knowledge-editor-surface")
            expect(imported_media_editor.locator(".knowledge-image-node img")).to_be_visible(timeout=10000)
            page.wait_for_function(
                "() => { const image = document.querySelector('.knowledge-detail-body .knowledge-image-node img'); return Boolean(image && image.complete && image.naturalWidth > 0); }",
                timeout=10000,
            )
            expect(imported_media_editor.locator(".knowledge-attachment-node")).to_be_visible(timeout=10000)
            imported_knowledge_detail.locator(".knowledge-detail-actions .button-secondary").click()

            # Full ZIP includes the referenced local media binaries. Verify manifest,
            # exact bytes and CRC, then tamper with a payload and prove import fails closed.
            navigation.get_by_role("link", name="设置与数据").click()
            settings_page = page.locator(".settings-page")
            zip_panel = settings_page.locator(".panel").filter(has_text="完整 ZIP 备份与恢复")
            with page.expect_download(timeout=15000) as zip_download_info:
                zip_panel.get_by_role("button", name="导出完整 ZIP 备份").click()
            zip_download = zip_download_info.value
            assert zip_download.suggested_filename.endswith(".zip")
            with zipfile.ZipFile(zip_download.path(), "r") as zip_archive:
                assert zip_archive.testzip() is None
                assert "manifest.json" in zip_archive.namelist()
                zip_manifest = json.loads(zip_archive.read("manifest.json").decode("utf-8"))
                assert zip_manifest["app"] == "zhixing-workspace"
                assert zip_manifest["format"] == "zhixing-workspace-full-backup"
                assert zip_manifest["formatVersion"] == 1
                assert zip_manifest["workspaceVersion"] == 5
                assert zip_manifest["state"]["profileName"] == "E2E JSON 恢复称呼"
                assert len(zip_manifest["media"]) == 2
                media_by_name = {entry["name"]: entry for entry in zip_manifest["media"]}
                image_entry = media_by_name["e2e-knowledge-image.png"]
                attachment_entry = media_by_name["e2e-knowledge-attachment.txt"]
                assert zip_archive.read(image_entry["archivePath"]) == tiny_png()
                assert zip_archive.read(attachment_entry["archivePath"]) == attachment_bytes

            with open(zip_download.path(), "rb") as zip_file:
                valid_zip_bytes = zip_file.read()
            damaged_zip_bytes = bytearray(valid_zip_bytes)
            attachment_offset = damaged_zip_bytes.find(attachment_bytes)
            assert attachment_offset >= 0, "The exported ZIP must contain the exact attachment payload."
            damaged_zip_bytes[attachment_offset] ^= 0x01

            # Use a separate, fresh browser profile so a successful restore must
            # recreate both binaries in a new IndexedDB media repository, not reuse
            # the source tab's existing media records.
            restore_context = browser.new_context(viewport={"width": 1440, "height": 1000})
            try:
                restore_page = restore_context.new_page()
                restore_page.on("pageerror", lambda error: page_errors.append(str(error)))
                restore_page.goto(BASE_URL, wait_until="domcontentloaded")
                expect(restore_page.locator(".app-frame")).to_be_visible(timeout=15000)
                restore_navigation = restore_page.get_by_role("navigation", name="主导航")
                restore_navigation.get_by_role("link", name="设置与数据").click()
                restore_settings = restore_page.locator(".settings-page")
                restore_workspace_panel = restore_settings.locator(".panel").filter(has_text="本地工作区")
                restore_profile_input = restore_workspace_panel.locator('input[autocomplete="nickname"]')
                initial_restore_profile = restore_profile_input.input_value()
                restore_zip_panel = restore_settings.locator(".panel").filter(has_text="完整 ZIP 备份与恢复")
                restore_zip_input = restore_zip_panel.locator('input[type="file"][accept="application/zip,.zip"]')

                restore_page.once("dialog", lambda dialog: dialog.accept())
                restore_zip_input.set_input_files({
                    "name": "e2e-damaged-full-backup.zip",
                    "mimeType": "application/zip",
                    "buffer": bytes(damaged_zip_bytes),
                })
                expect(restore_settings.locator('.error-panel[role="alert"]')).to_contain_text(
                    "ZIP 文件校验失败", timeout=15000
                )
                expect(restore_profile_input).to_have_value(initial_restore_profile)

                # The untouched archive must restore the workspace and both binary
                # assets into this clean browser profile.
                restore_page.once("dialog", lambda dialog: dialog.accept())
                restore_zip_input.set_input_files({
                    "name": "e2e-valid-full-backup.zip",
                    "mimeType": "application/zip",
                    "buffer": valid_zip_bytes,
                })
                expect(restore_settings.locator('.notice-panel[role="status"]')).to_contain_text(
                    "完整 ZIP 恢复成功", timeout=20000
                )
                expect(restore_settings.locator('.notice-panel[role="status"]')).to_contain_text(
                    "2 个附件", timeout=20000
                )
                expect(restore_profile_input).to_have_value("E2E JSON 恢复称呼")

                restore_navigation.get_by_role("link", name="知识库").click()
                restored_zip_card = restore_page.locator(".knowledge-card").filter(has_text=edited_knowledge_title)
                expect(restored_zip_card).to_be_visible(timeout=15000)
                restored_zip_card.locator(".knowledge-card-open").click()
                restored_zip_detail = restore_page.get_by_role("dialog", name="知识卡片详情")
                restored_zip_editor = restored_zip_detail.locator(".knowledge-detail-body .knowledge-editor-surface")
                expect(restored_zip_editor.locator(".knowledge-image-node img")).to_be_visible(timeout=10000)
                restore_page.wait_for_function(
                    "() => { const image = document.querySelector('.knowledge-detail-body .knowledge-image-node img'); return Boolean(image && image.complete && image.naturalWidth > 0); }",
                    timeout=10000,
                )
                restored_zip_attachment = restored_zip_editor.locator(".knowledge-attachment-node")
                expect(restored_zip_attachment).to_be_visible(timeout=10000)

                restore_page.reload(wait_until="networkidle")
                restored_zip_card = restore_page.locator(".knowledge-card").filter(has_text=edited_knowledge_title)
                expect(restored_zip_card).to_be_visible(timeout=10000)
                restored_zip_card.locator(".knowledge-card-open").click()
                restored_zip_detail = restore_page.get_by_role("dialog", name="知识卡片详情")
                restored_zip_editor = restored_zip_detail.locator(".knowledge-detail-body .knowledge-editor-surface")
                expect(restored_zip_editor.locator(".knowledge-image-node img")).to_be_visible(timeout=10000)
                restore_page.wait_for_function(
                    "() => { const image = document.querySelector('.knowledge-detail-body .knowledge-image-node img'); return Boolean(image && image.complete && image.naturalWidth > 0); }",
                    timeout=10000,
                )
                restored_zip_attachment = restored_zip_editor.locator(".knowledge-attachment-node")
                with restore_page.expect_download(timeout=10000) as restored_download_info:
                    restored_zip_attachment.click()
                restored_download = restored_download_info.value
                assert restored_download.suggested_filename == "e2e-knowledge-attachment.txt"
                with open(restored_download.path(), "rb") as downloaded_file:
                    assert downloaded_file.read() == attachment_bytes
            finally:
                restore_context.close()

            # Recovery mode is a distinct boot path. Start with a valid IndexedDB
            # baseline, corrupt only the legacy localStorage mirror, and verify that
            # the original bytes are preserved until a deliberate recovery action.
            damaged_legacy_raw = '{"version":5,"profileName":"E2E damaged legacy snapshot"'
            reset_context, reset_page = start_recovery_profile(browser, damaged_legacy_raw, page_errors)
            try:
                recovery_page = reset_page.locator(".recovery-page")
                reset_button = recovery_page.get_by_role("button", name="放弃损坏数据并初始化空工作区")
                expect(reset_button).to_be_disabled()
                with reset_page.expect_download(timeout=10000) as raw_download_info:
                    recovery_page.get_by_role("button", name="下载原始本地数据").click()
                raw_download = raw_download_info.value
                assert raw_download.suggested_filename.endswith(".txt")
                with open(raw_download.path(), "rb") as original_file:
                    assert original_file.read().decode("utf-8") == damaged_legacy_raw
                expect(reset_button).to_be_enabled()
                reset_page.once("dialog", lambda dialog: dialog.accept())
                reset_button.click()
                expect(reset_page.locator(".recovery-page")).to_have_count(0, timeout=15000)
                expect(reset_page.locator(".app-global-search")).to_be_visible(timeout=10000)
                assert recovery_snapshot_contains(reset_page, damaged_legacy_raw), (
                    "Reset must retain the original damaged Recovery snapshot."
                )
                reset_navigation = reset_page.get_by_role("navigation", name="主导航")
                reset_navigation.get_by_role("link", name="设置与数据").click()
                reset_settings = reset_page.locator(".settings-page")
                reset_workspace_panel = reset_settings.locator(".panel").filter(has_text="本地工作区")
                expect(reset_workspace_panel.locator('input[autocomplete="nickname"]')).to_have_value("朋友")
                reset_page.reload(wait_until="networkidle")
                expect(reset_page.locator(".recovery-page")).to_have_count(0)
                expect(reset_page.locator(".app-frame")).to_be_visible()
            finally:
                reset_context.close()

            # Recovery JSON rejects malformed input without leaving Recovery mode,
            # then restores a valid V5 workspace while retaining the original snapshot.
            damaged_json_raw = '{"version":5,"profileName":"E2E damaged JSON recovery"'
            recovery_json_context, recovery_json_page = start_recovery_profile(
                browser, damaged_json_raw, page_errors
            )
            try:
                recovery_json_page.once("dialog", lambda dialog: dialog.accept())
                recovery_json_page.locator(
                    '.recovery-page input[type="file"][accept="application/json,.json"]'
                ).set_input_files({
                    "name": "e2e-invalid-recovery.json",
                    "mimeType": "application/json",
                    "buffer": b"{ invalid recovery JSON",
                })
                expect(recovery_json_page.locator(".recovery-page .inline-warning[role='alert']")).to_contain_text(
                    "备份文件不是有效的 JSON", timeout=10000
                )
                expect(recovery_json_page.locator(".recovery-page")).to_be_visible()
                assert recovery_snapshot_contains(recovery_json_page, damaged_json_raw)

                recovery_json_backup = dict(json_backup)
                recovery_json_state = dict(json_backup["state"])
                recovery_json_state["profileName"] = "E2E Recovery JSON 已恢复"
                recovery_json_state["notes"] = []
                recovery_json_backup["state"] = recovery_json_state
                recovery_json_bytes = json.dumps(
                    recovery_json_backup, ensure_ascii=False
                ).encode("utf-8")
                recovery_json_page.once("dialog", lambda dialog: dialog.accept())
                recovery_json_page.locator(
                    '.recovery-page input[type="file"][accept="application/json,.json"]'
                ).set_input_files({
                    "name": "e2e-valid-recovery.json",
                    "mimeType": "application/json",
                    "buffer": recovery_json_bytes,
                })
                expect(recovery_json_page.locator(".recovery-page")).to_have_count(0, timeout=15000)
                assert recovery_snapshot_contains(recovery_json_page, damaged_json_raw)
                recovery_json_navigation = recovery_json_page.get_by_role("navigation", name="主导航")
                recovery_json_navigation.get_by_role("link", name="设置与数据").click()
                recovery_json_settings = recovery_json_page.locator(".settings-page")
                recovery_json_workspace = recovery_json_settings.locator(".panel").filter(has_text="本地工作区")
                expect(recovery_json_workspace.locator('input[autocomplete="nickname"]')).to_have_value(
                    "E2E Recovery JSON 已恢复"
                )
                recovery_json_page.reload(wait_until="networkidle")
                expect(recovery_json_page.locator(".recovery-page")).to_have_count(0)
                expect(
                    recovery_json_page.locator(".settings-page .panel").filter(has_text="本地工作区")
                    .locator('input[autocomplete="nickname"]')
                ).to_have_value("E2E Recovery JSON 已恢复", timeout=10000)
            finally:
                recovery_json_context.close()

            # Recovery ZIP rejects CRC-damaged archives without abandoning protection,
            # then restores the intact archive including binaries in this fresh profile.
            damaged_zip_raw = '{"version":5,"profileName":"E2E damaged ZIP recovery"'
            recovery_zip_context, recovery_zip_page = start_recovery_profile(
                browser, damaged_zip_raw, page_errors
            )
            try:
                with recovery_zip_page.expect_download(timeout=10000) as recovery_raw_info:
                    recovery_zip_page.locator(".recovery-page").get_by_role(
                        "button", name="下载原始本地数据"
                    ).click()
                recovery_raw_download = recovery_raw_info.value
                with open(recovery_raw_download.path(), "rb") as original_file:
                    assert original_file.read().decode("utf-8") == damaged_zip_raw

                recovery_zip_input = recovery_zip_page.locator(
                    '.recovery-page input[type="file"][accept="application/zip,.zip"]'
                )
                recovery_zip_page.once("dialog", lambda dialog: dialog.accept())
                recovery_zip_input.set_input_files({
                    "name": "e2e-damaged-recovery.zip",
                    "mimeType": "application/zip",
                    "buffer": bytes(damaged_zip_bytes),
                })
                expect(recovery_zip_page.locator(".recovery-page .inline-warning[role='alert']")).to_contain_text(
                    "ZIP 文件校验失败", timeout=15000
                )
                expect(recovery_zip_page.locator(".recovery-page")).to_be_visible()
                assert recovery_snapshot_contains(recovery_zip_page, damaged_zip_raw)

                recovery_zip_page.once("dialog", lambda dialog: dialog.accept())
                recovery_zip_input.set_input_files({
                    "name": "e2e-valid-recovery.zip",
                    "mimeType": "application/zip",
                    "buffer": valid_zip_bytes,
                })
                expect(recovery_zip_page.locator(".recovery-page")).to_have_count(0, timeout=20000)
                assert recovery_snapshot_contains(recovery_zip_page, damaged_zip_raw)
                recovery_zip_navigation = recovery_zip_page.get_by_role("navigation", name="主导航")
                recovery_zip_navigation.get_by_role("link", name="知识库").click()
                recovery_zip_card = recovery_zip_page.locator(".knowledge-card").filter(
                    has_text=edited_knowledge_title
                )
                expect(recovery_zip_card).to_be_visible(timeout=15000)
                recovery_zip_card.locator(".knowledge-card-open").click()
                recovery_zip_detail = recovery_zip_page.get_by_role("dialog", name="知识卡片详情")
                recovery_zip_editor = recovery_zip_detail.locator(
                    ".knowledge-detail-body .knowledge-editor-surface"
                )
                expect(recovery_zip_editor.locator(".knowledge-image-node img")).to_be_visible(timeout=10000)
                recovery_zip_page.wait_for_function(
                    "() => { const image = document.querySelector('.knowledge-detail-body .knowledge-image-node img'); return Boolean(image && image.complete && image.naturalWidth > 0); }",
                    timeout=10000,
                )
                recovery_zip_page.reload(wait_until="networkidle")
                recovery_zip_card = recovery_zip_page.locator(".knowledge-card").filter(
                    has_text=edited_knowledge_title
                )
                expect(recovery_zip_card).to_be_visible(timeout=10000)
                recovery_zip_card.locator(".knowledge-card-open").click()
                recovery_zip_detail = recovery_zip_page.get_by_role("dialog", name="知识卡片详情")
                recovery_zip_editor = recovery_zip_detail.locator(
                    ".knowledge-detail-body .knowledge-editor-surface"
                )
                recovery_zip_attachment = recovery_zip_editor.locator(".knowledge-attachment-node")
                with recovery_zip_page.expect_download(timeout=10000) as recovery_download_info:
                    recovery_zip_attachment.click()
                recovery_download = recovery_download_info.value
                assert recovery_download.suggested_filename == "e2e-knowledge-attachment.txt"
                with open(recovery_download.path(), "rb") as downloaded_file:
                    assert downloaded_file.read() == attachment_bytes
            finally:
                recovery_zip_context.close()

            if page_errors:
                raise AssertionError("Unhandled browser page errors:\n" + "\n".join(page_errors))

            print("PASS: Vue daily records, ledger template reuse/rename/delete snapshots, income/expense analytics and bookkeeper/date/type filters, resources, knowledge local media, JSON V5 and full ZIP recovery, Recovery mode, reload, and delete-undo browser acceptance.")
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
