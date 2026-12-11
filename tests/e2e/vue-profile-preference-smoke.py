#!/usr/bin/env python3
"""Isolated Chromium acceptance for the personal display-name preference."""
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


def open_settings(page):
    navigation = page.get_by_role("navigation", name="主导航")
    navigation.get_by_role("link", name="设置与数据").click()
    settings = page.locator(".settings-page")
    expect(settings).to_be_visible(timeout=10000)
    preferences = settings.locator("section.panel").filter(
        has=page.get_by_role("heading", name="个人显示偏好", exact=True)
    )
    expect(preferences).to_be_visible()
    return settings, preferences


def open_dashboard(page):
    navigation = page.get_by_role("navigation", name="主导航")
    navigation.get_by_role("link", name="总览").click()
    welcome = page.locator(".welcome-panel h2")
    expect(welcome).to_be_visible(timeout=10000)
    return welcome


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
            avatar = page.locator(".app-profile-avatar")
            expect(avatar).to_have_text("朋")
            expect(avatar).to_have_attribute("title", "朋友")

            # The fresh V5 workspace starts with the legacy default display name.
            settings, preferences = open_settings(page)
            name_input = preferences.locator('input[autocomplete="nickname"]')
            save_button = preferences.get_by_role("button", name="保存偏好")
            expect(name_input).to_have_value("朋友")
            expect(name_input).to_have_attribute("maxlength", "30")
            expect(save_button).to_be_disabled()

            # Leading/trailing whitespace is normalized before the workspace
            # transaction commits, and the input becomes clean after success.
            name_input.fill("  知行用户  ")
            expect(save_button).to_be_enabled()
            save_button.click()
            expect(settings.locator('.notice-panel[role="status"]')).to_contain_text(
                "个人显示称呼已保存。", timeout=10000
            )
            expect(name_input).to_have_value("知行用户")
            expect(save_button).to_be_disabled()

            welcome = open_dashboard(page)
            expect(welcome).to_have_text("知行用户，让重要的事情，有处可循。")
            expect(avatar).to_have_text("知")
            expect(avatar).to_have_attribute("title", "知行用户")

            # A full browser reload must rehydrate both the preference form
            # and the visible dashboard/header from the persisted workspace.
            page.reload(wait_until="networkidle")
            expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
            expect(page.locator(".welcome-panel h2")).to_have_text(
                "知行用户，让重要的事情，有处可循。"
            )
            expect(page.locator(".app-profile-avatar")).to_have_text("知")
            settings, preferences = open_settings(page)
            name_input = preferences.locator('input[autocomplete="nickname"]')
            expect(name_input).to_have_value("知行用户")

            # The browser field and save normalization both enforce the
            # documented 30-character limit.
            long_name = "名" * 35
            bounded_name = "名" * 30
            name_input.fill("")
            name_input.press_sequentially(long_name)
            expect(name_input).to_have_value(bounded_name)
            preferences.get_by_role("button", name="保存偏好").click()
            expect(settings.locator('.notice-panel[role="status"]')).to_contain_text(
                "个人显示称呼已保存。", timeout=10000
            )
            expect(name_input).to_have_value(bounded_name)
            welcome = open_dashboard(page)
            expect(welcome).to_have_text(f"{bounded_name}，让重要的事情，有处可循。")
            expect(page.locator(".app-profile-avatar")).to_have_text("名")

            # Whitespace-only values normalize back to the compatible default.
            settings, preferences = open_settings(page)
            name_input = preferences.locator('input[autocomplete="nickname"]')
            name_input.fill("   ")
            preferences.get_by_role("button", name="保存偏好").click()
            expect(settings.locator('.notice-panel[role="status"]')).to_contain_text(
                "个人显示称呼已保存。", timeout=10000
            )
            expect(name_input).to_have_value("朋友")
            welcome = open_dashboard(page)
            expect(welcome).to_have_text("朋友，让重要的事情，有处可循。")
            expect(page.locator(".app-profile-avatar")).to_have_text("朋")
            expect(page.locator(".app-profile-avatar")).to_have_attribute("title", "朋友")

            page.reload(wait_until="networkidle")
            expect(page.locator(".app-frame")).to_be_visible(timeout=15000)
            expect(page.locator(".welcome-panel h2")).to_have_text(
                "朋友，让重要的事情，有处可循。"
            )
            settings, preferences = open_settings(page)
            expect(preferences.locator('input[autocomplete="nickname"]')).to_have_value("朋友")

            assert not page_errors, f"Unexpected browser errors: {page_errors}"
            assert not supabase_requests, f"Local E2E unexpectedly contacted Supabase: {supabase_requests}"
            print(
                "PASS: Vue profile display-name default, dirty/save state, whitespace normalization, "
                "30-character bound, dashboard/avatar propagation, blank fallback and reload persistence."
            )
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
