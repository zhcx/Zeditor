import test from 'node:test';
import assert from 'node:assert/strict';
import { buildThemeExportCss } from '../src/components/Export/exportTemplates.ts';

test('buildThemeExportCss 对未知主题返回 null', () => {
  assert.equal(buildThemeExportCss('no-such-theme'), null);
});

test('buildThemeExportCss 将浅色主题 token 映射到导出 CSS', () => {
  const css = buildThemeExportCss('ocean-blue');
  assert.ok(css, '应返回 CSS 字符串');
  assert.ok(css.includes('.export-document'), '应作用于 .export-document');
  assert.ok(css.includes('#356ae6'), 'ocean-blue 强调色 #356ae6 应出现');
  assert.ok(css.includes('pre{background:'), '应包含代码块背景');
  assert.ok(css.includes('blockquote{border-left:3px solid'), '应包含引用强调色');
  assert.ok(css.includes('th{background:'), '应包含表头背景');
});

test('buildThemeExportCss 将深色主题 token 映射到导出 CSS', () => {
  const css = buildThemeExportCss('midnight');
  assert.ok(css);
  assert.ok(css.includes('#6ea8fe'), 'midnight 强调色应出现');
});

test('buildThemeExportCss 输出不含外部资源或脚本', () => {
  for (const id of ['ocean-blue', 'midnight', 'paper', 'blue-topaz']) {
    const css = buildThemeExportCss(id);
    assert.ok(css, `${id} 应返回 CSS`);
    assert.ok(!/@import/.test(css), `${id} 不含 @import`);
    assert.ok(!/javascript:/i.test(css), `${id} 不含 javascript:`);
    assert.ok(!/<script/i.test(css), `${id} 不含 script`);
    assert.ok(!/url\(/i.test(css), `${id} 不含 url() 外部引用`);
  }
});