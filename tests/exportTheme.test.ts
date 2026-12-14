import test from 'node:test';
import assert from 'node:assert/strict';
import { applyExportTemplate, buildThemeExportCss, getExportTemplate } from '../src/components/Export/exportTemplates.ts';

test('buildThemeExportCss 对未知主题返回 null', () => {
  assert.equal(buildThemeExportCss('no-such-theme'), null);
});

test('buildThemeExportCss 将明亮主题 token 映射到导出 CSS', () => {
  const css = buildThemeExportCss('light');
  assert.ok(css, '应返回 CSS 字符串');
  assert.ok(css.includes('.export-document'), '应作用于 .export-document');
  assert.ok(css.includes('#2563EB'), 'light 强调色 #2563EB 应出现');
  assert.ok(css.includes('pre{background:'), '应包含代码块背景');
  assert.ok(css.includes('blockquote{border-left:3px solid'), '应包含引用强调色');
  assert.ok(css.includes('th{background:'), '应包含表头背景');
});

test('buildThemeExportCss 将深色主题 token 映射到导出 CSS', () => {
  const css = buildThemeExportCss('dark');
  assert.ok(css);
  assert.ok(css.includes('#60A5FA'), 'dark 强调色应出现');
});

test('buildThemeExportCss 输出不含外部资源或脚本', () => {
  for (const id of ['light', 'dark']) {
    const css = buildThemeExportCss(id);
    assert.ok(css, `${id} 应返回 CSS`);
    assert.ok(!/@import/.test(css), `${id} 不含 @import`);
    assert.ok(!/javascript:/i.test(css), `${id} 不含 javascript:`);
    assert.ok(!/<script/i.test(css), `${id} 不含 script`);
    assert.ok(!/url\(/i.test(css), `${id} 不含 url() 外部引用`);
  }
});

test('buildThemeExportCss 尊重用户 theme_overrides 覆盖与背景色', () => {
  const css = buildThemeExportCss('dark', { 'accent-color': '#ff5500', 'bg-document': '#101418' });
  assert.ok(css);
  assert.ok(css.includes('#101418'), '应应用覆盖的文档背景色');
  assert.ok(/#ff5500/i.test(css), '应应用覆盖的强调色');
});

test('applyExportTemplate 阻断 template.font 的 style 逃逸与 XSS 注入', () => {
  const malicious = {
    ...getExportTemplate('github'),
    font: 'Arial}</style><script>alert(1)</script><style>body{font-family:Arial',
  };
  const output = applyExportTemplate('<p>ok</p>', 'Doc', malicious);
  assert.ok(!output.includes('<script>'), '不应允许通过 template.font 注入 script 标签');
  assert.ok(!output.includes('</style><script'), '不应允许通过 template.font 逃逸 style 标签');
});
