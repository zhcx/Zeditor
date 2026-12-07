import test from 'node:test';
import assert from 'node:assert/strict';
import { THEMES, getThemeById } from '../src/themes/index.ts';
import { contrastRatio, parseHex } from '../src/themes/colorTokens.ts';

const rgb = (value: string) => {
  const color = parseHex(value);
  assert.ok(color, ` expected hex colour, received ${value}`);
  return color;
};

const MD_TOKENS = ['md-h1', 'md-h2', 'md-h3', 'md-h4', 'md-h5', 'md-h6', 'md-link', 'md-blockquote'];
const HEADING_TOKENS = ['md-h1', 'md-h2', 'md-h3', 'md-h4', 'md-h5', 'md-h6'];

test('两套主题均派生 Markdown 渲染层 token（--md-*）', () => {
  assert.equal(THEMES.length, 2);
  for (const theme of THEMES) {
    for (const token of MD_TOKENS) {
      assert.ok(theme.vars[token], `主题 ${theme.id} 缺少 ${token}`);
    }
  }
});

test('标题梯度缺省回退与既有渲染完全一致（零回归）', () => {
  // h1-h4=text-color、h5=text-secondary、h6=text-color、
  // link=accent-color、blockquote=text-secondary。
  const noGradient = ['light', 'dark'];
  for (const id of noGradient) {
    const theme = getThemeById(id);
    assert.ok(theme, `主题 ${id} 应存在`);
    if (!theme) continue;
    assert.equal(theme.vars['md-h1'], theme.vars['text-color'], `${id} md-h1 应=text-color`);
    assert.equal(theme.vars['md-h2'], theme.vars['text-color'], `${id} md-h2 应=text-color`);
    assert.equal(theme.vars['md-h3'], theme.vars['text-color'], `${id} md-h3 应=text-color`);
    assert.equal(theme.vars['md-h4'], theme.vars['text-color'], `${id} md-h4 应=text-color`);
    assert.equal(theme.vars['md-h5'], theme.vars['text-secondary'], `${id} md-h5 应=text-secondary`);
    assert.equal(theme.vars['md-h6'], theme.vars['text-color'], `${id} md-h6 应=text-color`);
    assert.equal(theme.vars['md-link'], theme.vars['accent-color'], `${id} md-link 应=accent-color`);
    assert.equal(theme.vars['md-blockquote'], theme.vars['text-secondary'], `${id} md-blockquote 应=text-secondary`);
  }
});

test('Markdown 链接与引用色为合法 hex 且标题对文档背景可读', () => {
  for (const theme of THEMES) {
    assert.ok(parseHex(theme.vars['md-link']), `${theme.id} md-link 应为合法 hex`);
    assert.ok(parseHex(theme.vars['md-blockquote']), `${theme.id} md-blockquote 应为合法 hex`);
    const surface = rgb(theme.vars['bg-document']);
    for (const token of HEADING_TOKENS) {
      const ratio = contrastRatio(rgb(theme.vars[token]), surface);
      assert.ok(ratio >= 4.5, `${theme.id} ${token} 对文档背景对比度 ${ratio.toFixed(2)} 低于 4.5:1`);
    }
  }
});
