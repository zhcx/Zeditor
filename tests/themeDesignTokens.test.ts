import test from 'node:test';
import assert from 'node:assert/strict';
import { THEMES } from '../src/themes/index.ts';
import { contrastRatio, parseHex, readableForeground } from '../src/themes/colorTokens.ts';

const rgb = (value: string) => {
  const color = parseHex(value);
  assert.ok(color, ` expected hex colour, received ${value}`);
  return color;
};

test('注册表仅保留明亮的「明亮 / 深色」两套主题', () => {
  const ids = THEMES.map(theme => theme.id);
  assert.deepEqual(ids, ['light', 'dark'], '应只保留明亮与深色两套主题');
  assert.equal(THEMES.filter(theme => theme.mode === 'light').length, 1);
  assert.equal(THEMES.filter(theme => theme.mode === 'dark').length, 1);
});

test('两套主题使用 Clean Paper / Midnight Slate 色板与单一强调蓝', () => {
  const light = THEMES.find(theme => theme.id === 'light')!.vars;
  const dark = THEMES.find(theme => theme.id === 'dark')!.vars;
  assert.equal(light['bg-app'], '#F6F7F9');
  assert.equal(light['bg-panel'], '#F8F9FB');
  assert.equal(light['bg-document'], '#FFFFFF');
  assert.equal(light['brand-color'], '#1D4ED8');
  assert.equal(light['accent-color'], '#2563EB');
  assert.equal(light['text-primary'], '#1E293B');
  assert.equal(light['text-secondary'], '#475569');
  assert.equal(light['text-muted'], '#5B6B80');
  assert.equal(light['border'], '#DFE4EC');
  assert.equal(dark['bg-app'], '#0F172A');
  assert.equal(dark['bg-panel'], '#182234');
  assert.equal(dark['bg-document'], '#151E2E');
  assert.equal(dark['bg-elevated'], '#1F2B3F');
  assert.equal(dark['accent-color'], '#60A5FA');
  assert.equal(dark['text-primary'], '#E6EEF8');
  assert.equal(dark['text-secondary'], '#B8C5D6');
  assert.equal(dark['border'], '#2C3B52');
});

test('所有主题的实心强调按钮前景色达到 AA 对比度', () => {
  for (const theme of THEMES) {
    const accent = theme.vars['accent-solid'];
    const foreground = theme.vars['on-accent'];
    assert.equal(foreground, readableForeground(accent), `${theme.id} 应选择最佳前景色`);
    assert.ok(contrastRatio(rgb(accent), rgb(foreground)) >= 4.5, `${theme.id} 主按钮对比度不足`);
  }
});

test('所有主题的强调文字和状态文字在文档表面可读', () => {
  for (const theme of THEMES) {
    const surface = theme.vars['bg-document'];
    for (const token of ['accent-text', 'success-text', 'warning-text', 'danger-text']) {
      assert.ok(contrastRatio(rgb(theme.vars[token]), rgb(surface)) >= 4.5, `${theme.id} ${token} 对比度不足`);
    }
  }
});

test('所有主题的 UI 次级与弱化文字在侧栏表面达到 AA', () => {
  for (const theme of THEMES) {
    const surface = theme.vars['bg-panel'];
    for (const token of ['secondary-text', 'muted-text']) {
      assert.ok(contrastRatio(rgb(theme.vars[token]), rgb(surface)) >= 4.5, `${theme.id} ${token} 对比度不足`);
    }
  }
});
