#!/usr/bin/env python3
"""Vue/Tiptap browser parity matrix for all 56 legacy knowledge-editor operations."""
import os
import time
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


BASE_URL = os.environ.get("ZHIXING_E2E_BASE_URL", "http://127.0.0.1:4173/")


def tiny_png() -> bytes:
    """Return a valid 1x1 RGBA PNG without external image dependencies."""
    import binascii
    import struct
    import zlib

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


def reset_selection(editor, text: str = "Alpha") -> None:
    editor.fill(text)
    editor.press("Control+A")


def html(editor) -> str:
    return editor.evaluate("(element) => element.innerHTML")


def assert_html(editor, fragment: str, label: str) -> None:
    actual = html(editor).lower()
    expected = fragment.lower()
    if len(expected) == 7 and expected.startswith("#"):
        try:
            red, green, blue = (int(expected[index:index + 2], 16) for index in (1, 3, 5))
            expected = f"rgb({red}, {green}, {blue})"
        except ValueError:
            pass
    assert expected in actual, f"{label}: expected {fragment!r} (normalized: {expected!r}) in {actual!r}"


def main() -> None:
    wait_for_preview()
    page_errors: list[str] = []
    external_requests: list[str] = []
    completed: list[str] = []

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        context.add_init_script(
            """(() => {
              window.__zhixingPromptQueue = [];
              window.prompt = (_message, defaultValue) => {
                const queue = window.__zhixingPromptQueue || [];
                return queue.length ? queue.shift() : (defaultValue ?? "");
              };
            })();"""
        )
        page = context.new_page()
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        page.on(
            "request",
            lambda request: external_requests.append(request.url)
            if "supabase.co" in request.url or "supabase.com" in request.url
            else None,
        )

        try:
            page.goto(BASE_URL, wait_until="domcontentloaded")
            navigation = page.get_by_role("navigation", name="主导航")
            expect(navigation).to_be_visible(timeout=15000)
            navigation.get_by_role("link", name="知识库").click()
            expect(page.locator(".knowledge-page .page-intro h2")).to_have_text("我的知识库")

            title = "E2E 知识编辑器完整工具矩阵"
            category = "E2E 工具矩阵"

            def open_new_editor():
                page.locator(".knowledge-page .page-intro button").click()
                new_dialog = page.get_by_role("dialog", name="新增知识卡片")
                expect(new_dialog).to_be_visible()
                new_dialog.locator(".knowledge-edit-form input").nth(0).fill(title)
                new_dialog.locator(".knowledge-edit-form input").nth(1).fill(category)
                new_editor = new_dialog.locator('.knowledge-editor-surface[role="textbox"]')
                new_blocks = new_dialog.locator('select[aria-label="段落样式"]')
                new_fonts = new_dialog.locator('select[aria-label="字体"]')
                new_sizes = new_dialog.locator('select[aria-label="字号"]')
                new_colors = new_dialog.locator('select[aria-label="文字颜色"]')
                new_highlights = new_dialog.locator('select[aria-label="文本高亮"]')
                return new_dialog, new_editor, new_blocks, new_fonts, new_sizes, new_colors, new_highlights

            dialog, editor, blocks, fonts, sizes, colors, highlights = open_new_editor()

            # Six inline marks: bold, italic, underline, strike, superscript, subscript.
            mark_cases = [
                ("加粗", "strong"),
                ("斜体", "em"),
                ("下划线", "u"),
                ("删除线", "s"),
                ("上标", "sup"),
                ("下标", "sub"),
            ]
            for label, tag in mark_cases:
                reset_selection(editor)
                dialog.get_by_role("button", name=label).click()
                expect(editor.locator(tag).filter(has_text="Alpha").first).to_contain_text("Alpha")
                completed.append(label)

            # Clear-format must remove marks without dropping the selected text.
            reset_selection(editor)
            dialog.get_by_role("button", name="加粗").click()
            dialog.get_by_role("button", name="清除格式").click()
            expect(editor).to_contain_text("Alpha")
            assert editor.locator("strong, em, u, s, del, sup, sub, mark").count() == 0
            completed.append("removeFormat")

            # Paragraph and block styles, including the legacy H1-H4 and PRE forms.
            block_cases = [
                ("paragraph", "p", "正文"),
                ("h1", "h1", "标题 1"),
                ("h2", "h2", "标题 2"),
                ("h3", "h3", "标题 3"),
                ("h4", "h4", "标题 4"),
                ("blockquote", "blockquote", "引用"),
                ("codeBlock", "pre", "代码段"),
            ]
            # Each block style gets a fresh Tiptap instance. Replacing text in a
            # code block or blockquote does not reset its schema ancestry.
            dialog.get_by_role("button", name="取消").click()
            dialog, editor, blocks, fonts, sizes, colors, highlights = open_new_editor()
            for value, tag, label in block_cases:
                reset_selection(editor)
                blocks.select_option(value)
                expect(editor.locator(tag).filter(has_text="Alpha").first).to_contain_text("Alpha")
                completed.append(f"block:{label}")
                dialog.get_by_role("button", name="取消").click()
                dialog, editor, blocks, fonts, sizes, colors, highlights = open_new_editor()

            # Every font family and size offered by V21.2.10 remains selectable.
            font_families = [
                "Arial", "Microsoft YaHei", "SimHei", "SimSun", "KaiTi",
                "FangSong", "LiSu", "YouYuan", "Georgia", "Consolas",
            ]
            for value in font_families:
                reset_selection(editor)
                fonts.select_option(value)
                assert_html(editor, "font-family:", f"font family {value}")
                assert_html(editor, value, f"font family value {value}")
                completed.append(f"font:{value}")

            font_sizes = ["13px", "16px", "18px", "24px", "32px", "48px"]
            for value in font_sizes:
                reset_selection(editor)
                sizes.select_option(value)
                assert_html(editor, "font-size:", f"font size {value}")
                assert_html(editor, value, f"font size value {value}")
                completed.append(f"size:{value}")

            text_colors = [
                "#34463a", "#b42318", "#d97706", "#15803d",
                "#1d4ed8", "#7e22ce", "#64748b",
            ]
            for value in text_colors:
                reset_selection(editor)
                colors.select_option(value)
                assert_html(editor, "color:", f"text color {value}")
                assert_html(editor, value, f"text color value {value}")
                completed.append(f"color:{value}")

            highlight_colors = [
                "#fff2a8", "#d9f99d", "#bfdbfe", "#fbcfe8", "#e9d5ff",
            ]
            for value in highlight_colors:
                reset_selection(editor)
                highlights.select_option(value)
                assert_html(editor, value, f"highlight {value}")
                completed.append(f"highlight:{value}")

            # The transparent option is an explicit remove-highlight action.
            reset_selection(editor)
            highlights.select_option("#fff2a8")
            highlights.select_option("transparent")
            expect(editor.locator("mark")).to_have_count(0)
            completed.append("highlight:transparent")

            # Alignment commands map to semantic block attributes.
            alignment_cases = [
                ("左对齐", "left"),
                ("居中", "center"),
                ("右对齐", "right"),
                ("两端对齐", "justify"),
            ]
            for label, value in alignment_cases:
                reset_selection(editor)
                dialog.get_by_role("button", name=label).click()
                assert_html(editor, f"text-align: {value}", f"alignment {value}")
                completed.append(f"alignment:{value}")

            # Legacy parity: alignment must survive conversion into a list.
            reset_selection(editor)
            dialog.get_by_role("button", name="居中").click()
            dialog.get_by_role("button", name="项目符号列表").click()
            expect(editor.locator("ul li").filter(has_text="Alpha").first).to_contain_text("Alpha")
            ul_style = (editor.locator("ul").first.get_attribute("style") or "").lower()
            li_style = (editor.locator("ul li").first.get_attribute("style") or "").lower()
            assert "text-align: center" in ul_style, f"list container lost alignment: {ul_style}"
            assert "text-align: center" in li_style, f"list item lost alignment: {li_style}"

            # Start standalone indent/list operations from a clean paragraph.
            dialog.get_by_role("button", name="取消").click()
            dialog, editor, blocks, fonts, sizes, colors, highlights = open_new_editor()

            # Indent and outdent are bounded, reversible operations.
            reset_selection(editor)
            dialog.get_by_role("button", name="增加缩进").click()
            assert_html(editor, "margin-left: 24px", "indent")
            completed.append("indent")
            dialog.get_by_role("button", name="减少缩进").click()
            assert "margin-left:" not in html(editor).lower()
            completed.append("outdent")

            # Both list types retain their text and the correct list structure.
            reset_selection(editor)
            dialog.get_by_role("button", name="项目符号列表").click()
            expect(editor.locator("ul li")).to_contain_text("Alpha")
            completed.append("unorderedList")
            reset_selection(editor)
            dialog.get_by_role("button", name="编号列表").click()
            expect(editor.locator("ol li").filter(has_text="Alpha").first).to_contain_text("Alpha")
            completed.append("orderedList")

            # Insert a safe link over selected text; reject unsafe schemes.
            reset_selection(editor)
            page.evaluate(
                "() => { window.__zhixingPromptQueue = ['https://example.test/knowledge']; }"
            )
            dialog.get_by_role("button", name="插入链接").click()
            expect(editor.locator('a[href="https://example.test/knowledge"]')).to_contain_text("Alpha")
            completed.append("insertLink")

            reset_selection(editor)
            page.evaluate(
                "() => { window.__zhixingPromptQueue = ['javascript:alert(1)']; }"
            )
            dialog.get_by_role("button", name="插入链接").click()
            expect(dialog.get_by_role("alert")).to_contain_text("链接只允许使用 http:// 或 https:// 地址。")
            expect(editor.locator("a[href^='javascript:']")).to_have_count(0)

            # Table dimensions are validated and bounded before insertion.
            reset_selection(editor)
            editor.press("Control+End")
            page.evaluate(
                "() => { window.__zhixingPromptQueue = ['2', '3']; }"
            )
            dialog.get_by_role("button", name="插入表格").click()
            expect(editor.locator("table")).to_have_count(1)
            expect(editor.locator("table tr")).to_have_count(2)
            expect(editor.locator("table tr").first.locator("th, td")).to_have_count(3)
            completed.append("insertTable")

            # Invalid dimensions must not mutate the document.
            reset_selection(editor)
            page.evaluate(
                "() => { window.__zhixingPromptQueue = ['13', '3']; }"
            )
            dialog.get_by_role("button", name="插入表格").click()
            expect(dialog.get_by_role("alert")).to_contain_text("表格行数需为 1–12 的整数")
            expect(editor.locator("table")).to_have_count(0)

            # The horizontal rule is inserted as a block, not serialized as text.
            reset_selection(editor)
            editor.press("Control+End")
            dialog.get_by_role("button", name="插入分隔线").click()
            expect(editor.locator("hr")).to_have_count(1)
            completed.append("insertHorizontalRule")

            # Undo/redo must reverse and reapply a real editor transaction.
            reset_selection(editor)
            dialog.get_by_role("button", name="加粗").click()
            expect(editor.locator("strong")).to_contain_text("Alpha")
            dialog.get_by_role("button", name="撤销").click()
            expect(editor.locator("strong")).to_have_count(0)
            expect(editor).to_contain_text("Alpha")
            dialog.get_by_role("button", name="重做").click()
            expect(editor.locator("strong")).to_contain_text("Alpha")
            completed.extend(["undo", "redo"])

            # Mixed-format combinations start from a fresh editor so undo/redo stored marks cannot leak in.
            dialog.get_by_role("button", name="取消").click()
            dialog, editor, blocks, fonts, sizes, colors, highlights = open_new_editor()
            reset_selection(editor)
            dialog.get_by_role("button", name="加粗").click()
            dialog.get_by_role("button", name="斜体").click()
            expect(editor.locator("strong em, em strong")).to_contain_text("Alpha")

            reset_selection(editor)
            fonts.select_option("Arial")
            sizes.select_option("18px")
            colors.select_option("#1d4ed8")
            highlights.select_option("#bfdbfe")
            assert_html(editor, "font-family:", "combined font family")
            assert_html(editor, "font-size:", "combined font size")
            assert_html(editor, "#1d4ed8", "combined text color")
            assert_html(editor, "#bfdbfe", "combined highlight")

            reset_selection(editor)
            blocks.select_option("h2")
            dialog.get_by_role("button", name="居中").click()
            dialog.get_by_role("button", name="增加缩进").click()
            assert_html(editor, "<h2", "combined heading")
            assert_html(editor, "text-align: center", "combined heading alignment")
            assert_html(editor, "margin-left: 24px", "combined heading indentation")

            reset_selection(editor)
            dialog.get_by_role("button", name="编号列表").click()
            # The existing bold mark must survive the heading-to-list conversion.
            expect(editor.locator("ol li strong")).to_contain_text("Alpha")

            # Save/reload persistence starts from a fresh paragraph, independent of prior list/mark state.
            dialog.get_by_role("button", name="取消").click()
            dialog, editor, blocks, fonts, sizes, colors, highlights = open_new_editor()
            reset_selection(editor, "Persisted Alpha")
            dialog.get_by_role("button", name="加粗").click()
            dialog.get_by_role("button", name="斜体").click()
            expect(editor.locator("strong em, em strong")).to_contain_text("Persisted Alpha")
            editor.press("Control+End")

            # Image and ordinary file insertion use the existing IndexedDB media adapter.
            image_input = dialog.locator('input[type="file"]').nth(0)
            image_input.set_input_files({
                "name": "e2e-toolbar-image.png",
                "mimeType": "image/png",
                "buffer": tiny_png(),
            })
            expect(dialog.locator(".knowledge-image-node img")).to_be_visible(timeout=10000)
            completed.append("insertImage")

            attachment_bytes = b"Vue editor toolbar matrix attachment\n"
            attachment_input = dialog.locator('input[type="file"]').nth(1)
            attachment_input.set_input_files({
                "name": "e2e-toolbar-attachment.txt",
                "mimeType": "text/plain",
                "buffer": attachment_bytes,
            })
            expect(dialog.locator(".knowledge-attachment-node")).to_be_visible(timeout=10000)
            completed.append("insertAttachment")

            dialog.get_by_role("button", name="保存知识卡片").click()
            card = page.locator(".knowledge-card").filter(has_text=title)
            expect(card).to_be_visible(timeout=10000)
            page.reload(wait_until="networkidle")
            navigation = page.get_by_role("navigation", name="主导航")
            navigation.get_by_role("link", name="知识库").click()
            card = page.locator(".knowledge-card").filter(has_text=title)
            expect(card).to_be_visible(timeout=10000)
            card.locator(".knowledge-card-open").click()
            detail = page.get_by_role("dialog", name="知识卡片详情")
            detail_editor = detail.locator(".knowledge-detail-body .knowledge-editor-surface")
            expect(detail_editor.locator("strong em, em strong")).to_contain_text("Persisted Alpha")
            expect(detail_editor.locator(".knowledge-image-node img")).to_be_visible(timeout=10000)
            expect(detail_editor.locator(".knowledge-attachment-node")).to_be_visible(timeout=10000)

            with page.expect_download(timeout=10000) as download_info:
                detail_editor.locator(".knowledge-attachment-node").click()
            downloaded = download_info.value
            assert downloaded.suggested_filename == "e2e-toolbar-attachment.txt"
            with open(downloaded.path(), "rb") as downloaded_file:
                assert downloaded_file.read() == attachment_bytes

            assert len(completed) == 58, f"Expected 56 legacy operations plus undo/redo checks, completed {len(completed)}: {completed}"
            assert not page_errors, f"Uncaught browser errors: {page_errors}"
            assert not external_requests, f"E2E unexpectedly contacted Supabase: {external_requests}"
            print(
                "PASS: Vue knowledge editor 56-operation parity matrix, "
                "format combinations, invalid-input guards, undo/redo, IndexedDB media, "
                "save/reload persistence, and exact attachment download."
            )
        except Exception:
            print("PAGE ERRORS:", page_errors)
            print("UNEXPECTED EXTERNAL REQUESTS:", external_requests)
            if page.locator("body").count():
                print("PAGE BODY:", page.locator("body").inner_text()[:5000])
            raise
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
