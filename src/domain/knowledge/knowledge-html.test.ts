import { describe, expect, it } from 'vitest';
import { knowledgeEditorInitialHtml, sanitizeKnowledgeHtml } from './knowledge-html';

const localRef = 'indexeddb-media://550e8400-e29b-41d4-a716-446655440000';
const cloudRef = 'supabase-storage://knowledge-media/550e8400-e29b-41d4-a716-446655440000/manual.pdf';

describe('knowledge HTML safety and compatibility', () => {
  it('removes executable markup, event handlers and javascript URLs', () => {
    const html = '<p onclick="alert(1)">safe</p><script>alert(2)</script><a href="javascript:alert(3)">bad link</a>';
    const output = sanitizeKnowledgeHtml(html);
    expect(output).toContain('safe');
    expect(output).not.toMatch(/<script|onclick|javascript:/i);
  });

  it('preserves legacy rich text styling and a supported local image reference', () => {
    const html = `<p style="font-family: Arial; font-size: 16px; text-align: center; color: #34463a">标题</p><span class="rich-image-frame" style="width:320px;height:220px"><img src="${localRef}" alt="流程图"></span>`;
    const output = sanitizeKnowledgeHtml(html);
    expect(output).toContain('font-family: Arial');
    expect(output).toContain('text-align: center');
    expect(output).toContain(localRef);
    expect(output).toContain('rich-image-frame');
  });

  it('preserves safe attachment references and removes untrusted media origins', () => {
    const html = `<a class="rich-attachment" download="manual.pdf" href="${cloudRef}">manual.pdf</a><img src="https://evil.example/image.png">`;
    const output = sanitizeKnowledgeHtml(html);
    expect(output).toContain(cloudRef);
    expect(output).toContain('download="manual.pdf"');
    expect(output).toContain('class="rich-attachment"');
    expect(output).not.toContain('knowledge-media.invalid');
    expect(output).not.toContain('evil.example');
  });

  it('converts legacy Markdown-like text into editable semantic HTML', () => {
    const output = knowledgeEditorInitialHtml('# 项目复盘\n\n- 发现问题\n- 完成修复\n\n```js\nconst ok = true;\n```');
    expect(output).toContain('<h1>项目复盘</h1>');
    expect(output).toContain('<ul>');
    expect(output).toContain('<pre><code>const ok = true;</code></pre>');
  });


  it('converts legacy FONT attributes and keeps safe inline emphasis and paint', () => {
    const output = sanitizeKnowledgeHtml('<font face="Microsoft YaHei" size="5" color="#b42318"><span style="font-weight:bold;text-decoration-line:underline">旧版格式</span></font>');
    expect(output).toContain('font-family: Microsoft YaHei');
    expect(output).toContain('font-size: 24px');
    expect(output).toMatch(/color:\s*(?:rgb\(180,35,24\)|#b42318)/);
    expect(output).toContain('font-weight: bold');
    expect(output).toContain('text-decoration-line: underline');
  });

  it('keeps supported external image references while rejecting executable image URLs', () => {
    const output = sanitizeKnowledgeHtml('<img src="https://cdn.example/image.png" alt="流程图"><img src="javascript:alert(1)"><img src="data:text/html;base64,PHNjcmlwdD4=">');
    expect(output).toContain('https://cdn.example/image.png');
    expect(output).not.toContain('javascript:');
    expect(output).not.toContain('data:text/html');
  });

  it('accepts the old editor FONT-size table and retains small text', () => {
    const output = sanitizeKnowledgeHtml('<font size="1">小字</font><font size="7">大字</font>');
    expect(output).toContain('font-size: 10px');
    expect(output).toContain('font-size: 48px');
  });

  it('rejects oversized rich content before sanitization', () => {
    expect(() => sanitizeKnowledgeHtml('x'.repeat(1_000_001))).toThrow(/正文不能超过/);
  });
});
