import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_TOKEN_SETTINGS,
  resolveThemeTokenValue,
  hasThemeOverrides,
  overrideKeyFor,
} from '../src/themes/themeSettings.ts';
import { THEMES, getThemeById } from '../src/themes/index.ts';

const settingById = (id: string) => {
  const setting = THEME_TOKEN_SETTINGS.find((s) => s.id === id);
  assert.ok(setting, `missing setting: ${id}`);
  return setting!;
};

test('THEME_TOKEN_SETTINGS：id 唯一、控件为 color、token 是合法 CSS 变量名', () => {
  const ids = new Set<string>();
  for (const setting of THEME_TOKEN_SETTINGS) {
    assert.ok(!ids.has(setting.id), `重复 id：${setting.id}`);
    ids.add(setting.id);
    assert.equal(setting.control, 'color');
    assert.ok(setting.tokens && setting.tokens.length > 0, `${setting.id} 缺少 tokens`);
    for (const token of setting.tokens!) {
      assert.match(token, /^--[a-z0-9-]+$/, `非法 token：${token}`);
    }
  }
  // 至少覆盖六级标题 + 链接 + 引用 + 代码块底色/文字。
  assert.ok(THEME_TOKEN_SETTINGS.length >= 10);
});

test('overrideKeyFor：去掉首个 token 的前导 --，与 theme_overrides 存储键一致', () => {
  assert.equal(overrideKeyFor(settingById('md-h1')), 'md-h1');
  assert.equal(overrideKeyFor(settingById('code-bg')), 'code-bg');
});

test('resolveThemeTokenValue：无覆盖时返回主题内置默认值', () => {
  const setting = settingById('md-h1');
  const theme = getThemeById('ocean-blue')!;
  // ocean-blue vars={}，md-h1 回退到 text-color；resolveThemeTokenValue 直接读 vars['md-h1']。
  assert.equal(resolveThemeTokenValue('ocean-blue', setting, undefined), theme.vars['md-h1']);
  assert.equal(theme.vars['md-h1'], theme.vars['text-color']);
});

test('resolveThemeTokenValue：有覆盖时返回用户值，空串视为无覆盖', () => {
  const setting = settingById('md-h1');
  const theme = getThemeById('ocean-blue')!;
  assert.equal(
    resolveThemeTokenValue('ocean-blue', setting, { 'ocean-blue': { 'md-h1': '#ff0000' } }),
    '#ff0000'
  );
  // 空串回退到主题默认（设置面板不会写入空串，但防御性处理）。
  assert.equal(
    resolveThemeTokenValue('ocean-blue', setting, { 'ocean-blue': { 'md-h1': '' } }),
    theme.vars['md-h1']
  );
});

test('hasThemeOverrides：仅当存在非空覆盖条目时为 true', () => {
  assert.equal(hasThemeOverrides('ocean-blue', undefined), false);
  assert.equal(hasThemeOverrides('ocean-blue', {}), false);
  assert.equal(hasThemeOverrides('ocean-blue', { 'ocean-blue': {} }), false);
  assert.equal(
    hasThemeOverrides('ocean-blue', { 'ocean-blue': { 'md-h1': '#ff0000' } }),
    true
  );
  // 别的主题有覆盖不影响当前主题。
  assert.equal(
    hasThemeOverrides('midnight', { 'ocean-blue': { 'md-h1': '#ff0000' } }),
    false
  );
});

test('每套主题都定义了全部可调 token，且值为 6 位 hex（color 输入框可用）', () => {
  const hex = /^#[0-9a-fA-F]{6}$/;
  for (const theme of THEMES) {
    for (const setting of THEME_TOKEN_SETTINGS) {
      const key = overrideKeyFor(setting);
      const value = theme.vars[key];
      assert.ok(value !== undefined, `${theme.id} 缺少可调 token ${key}`);
      assert.match(value!, hex, `${theme.id}.${key} 非 6 位 hex：${value}`);
    }
  }
});