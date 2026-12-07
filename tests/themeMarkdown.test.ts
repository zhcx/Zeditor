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

test('6 套主题均派生 Markdown 渲染层 token（--md-*）', () => {
  assert.equal(THEMES.length, 6);
  for (const theme of THEMES) {
    for (const token of MD_TOKENS) {
      assert.ok(theme.vars[token], `主题 ${theme.id} 缺少 ${token}`);
    }
  }
});

test('未定义标题梯度的主题 --md-* 回退与既有渲染完全一致（零回归）', () => {
  // 未传 markdown 的主题：
  // h1-h4=text-color、h5=text-secondary、h6=text-color（继承自 .preview-document 基色）、
  // link=accent-color、blockquote=text-secondary —— 与阶段 2 之前的渲染逐字一致。
  const noGradient = [
    'ocean-blue', 'midnight', 'paper', 'paper-dark',
  ];
  for (const id of noGradient) {
    const theme = getThemeById(id);
    assert.ok(theme, `主题 ${id} 应存在`);
    if (!theme) continue;
    assert.equal(theme.vars['md-h1'], theme.vars['text-color'], `${id} md-h1 应=text-color`);
    assert.equal(theme.vars['md-h2'], theme.vars['text-color'], `${id} md-h2 应=text-color`);
    assert.equal(theme.vars['md-h3'], theme.vars['text-color'], `${id} md-h3 应=text-color`);
    assert.equal(theme.vars['md-h4'], theme.vars['text-color'], `${id} md-h4 应=text-color`);
    assert.equal(theme.vars['md-h5'], theme.vars['text-secondary'], `${id} md-h5 应=text-secondary`);
    assert.equal(theme.vars['md-h6'], theme.vars['text-color'], `${id} md-h6 应=text-color（保留继承值）`);
    assert.equal(theme.vars['md-link'], theme.vars['accent-color'], `${id} md-link 应=accent-color`);
    assert.equal(theme.vars['md-blockquote'], theme.vars['text-secondary'], `${id} md-blockquote 应=text-secondary`);
  }
});

test('Blue Topaz 声明六级标题梯度且各级颜色互异', () => {
  for (const id of ['blue-topaz', 'blue-topaz-dark']) {
    const theme = getThemeById(id);
    assert.ok(theme, `主题 ${id} 应存在`);
    if (!theme) continue;
    const headings = HEADING_TOKENS.map(token => theme.vars[token]);
    assert.equal(new Set(headings).size, 6, `${id} 标题梯度应有 6 个互异颜色`);
    assert.ok(parseHex(theme.vars['md-link']), `${id} md-link 应为合法 hex`);
    assert.ok(parseHex(theme.vars['md-blockquote']), `${id} md-blockquote 应为合法 hex`);
  }
});

test('Blue Topaz 标题颜色对文档背景保持 ≥4.5:1 对比度（可读性）', () => {
  for (const id of ['blue-topaz', 'blue-topaz-dark']) {
    const theme = getThemeById(id);
    assert.ok(theme, `主题 ${id} 应存在`);
    if (!theme) continue;
    const surface = rgb(theme.vars['bg-document']);
    for (const token of HEADING_TOKENS) {
      const fg = rgb(theme.vars[token]);
      const ratio = contrastRatio(fg, surface);
      assert.ok(
        ratio >= 4.5,
        `${id} ${token}=${theme.vars[token]} 对 ${theme.vars['bg-document']} 对比度 ${ratio.toFixed(2)} 低于 4.5:1`,
      );
    }
  }
});