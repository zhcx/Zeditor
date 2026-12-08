import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  getThemeById,
  resolveEffectiveVars,
  derivedTokenKeys,
  DEFAULT_LIGHT_THEME_ID,
  DEFAULT_DARK_THEME_ID,
  SYSTEM_THEME,
} from '../src/themes/index.ts';
import { resolveThemePreference } from '../src/themes/apply.ts';
import {
  THEME_TOKEN_GROUPS,
  THEME_TOKEN_SETTINGS,
  resolveThemeTokenValue,
  hasThemeOverrides,
  overrideKeyFor,
} from '../src/themes/themeSettings.ts';
import { parseHex, contrastRatio } from '../src/themes/colorTokens.ts';

const readSrc = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

// ── ① resolveThemePreference：各分支（含 system 双向，mock matchMedia）──────────
test('① resolveThemePreference：light/dark/system(双向)/legacy-dark 归一化', () => {
  assert.equal(resolveThemePreference('light'), DEFAULT_LIGHT_THEME_ID);
  assert.equal(resolveThemePreference('dark'), DEFAULT_DARK_THEME_ID);
  assert.equal(DEFAULT_LIGHT_THEME_ID, 'light');
  assert.equal(DEFAULT_DARK_THEME_ID, 'dark');

  const g = globalThis as Record<string, unknown>;
  const original = g.window;
  try {
    // 系统偏好深色 → 旗舰 dark
    g.window = { matchMedia: (q: string) => ({ matches: String(q).includes('dark') }) };
    assert.equal(resolveThemePreference(SYSTEM_THEME), DEFAULT_DARK_THEME_ID);
    // 系统偏好浅色 → 旗舰 light
    g.window = { matchMedia: () => ({ matches: false }) };
    assert.equal(resolveThemePreference(SYSTEM_THEME), DEFAULT_LIGHT_THEME_ID);
  } finally {
    if (original === undefined) delete g.window;
    else g.window = original;
  }
  // 历史遗留深色主题 id 迁移到 dark（单一来源 loader.resolveUnknownTheme）
  assert.equal(resolveThemePreference('midnight'), DEFAULT_DARK_THEME_ID);
  assert.equal(resolveThemePreference('paper-dark'), DEFAULT_DARK_THEME_ID);
});

// ── ② resolveEffectiveVars：派生重算 / 派生回写 / 透传 / 无覆盖 ──────────────────
test('② resolveEffectiveVars：基础覆盖联动重算、派生覆盖回写、未知键透传、无覆盖直返', () => {
  const light = getThemeById('light')!;
  // 无覆盖（undefined 或空对象）直接返回 theme.vars（同一引用）
  assert.equal(resolveEffectiveVars(light), light.vars);
  assert.equal(resolveEffectiveVars(light, {}), light.vars);

  // 基础键覆盖 → 派生联动重算：改 text-primary，text-color 别名随之改变
  const textOverride = resolveEffectiveVars(light, { 'text-primary': '#123456' });
  assert.equal(textOverride['text-primary'], '#123456');
  assert.equal(textOverride['text-color'], '#123456');

  // 基础键覆盖 → 强调色派生（accent-soft / accent-text）随之重算
  const accentOverride = resolveEffectiveVars(light, { 'accent-color': '#ff0000' });
  assert.equal(accentOverride['accent-color'], '#ff0000');
  assert.match(accentOverride['accent-soft']!, /255,\s*0,\s*0/);

  // 派生键覆盖 → 重算后回写，不被派生管道冲掉
  const mdOverride = resolveEffectiveVars(light, { 'md-h1': '#abcdef' });
  assert.equal(mdOverride['md-h1'], '#abcdef');

  // 未知键原样透传（向前兼容历史配置里的任意 token）
  const passthrough = resolveEffectiveVars(light, { 'custom-token': '#111111' });
  assert.equal(passthrough['custom-token'], '#111111');
});

// ── ③ THEME_TOKEN_GROUPS：五组结构、43 项、控件与 token 合法 ─────────────────────
test('③ THEME_TOKEN_GROUPS：五组 / 43 项 / 全 color 控件 / token 合法 CSS 变量名', () => {
  assert.equal(THEME_TOKEN_GROUPS.length, 5);
  const expectedIds = ['base', 'text', 'interactive', 'state', 'editor'];
  assert.deepEqual(THEME_TOKEN_GROUPS.map((g) => g.id), expectedIds);
  const expectedCounts: Record<string, number> = { base: 9, text: 3, interactive: 5, state: 4, editor: 22 };
  let total = 0;
  for (const group of THEME_TOKEN_GROUPS) {
    assert.ok(group.label.length > 0, `组 ${group.id} 缺少 label`);
    assert.ok(group.description.length > 0, `组 ${group.id} 缺少 description`);
    assert.equal(group.settings.length, expectedCounts[group.id], `组 ${group.id} 数量不符`);
    total += group.settings.length;
    for (const setting of group.settings) {
      assert.equal(setting.control, 'color', `${setting.id} 控件应为 color`);
      assert.ok(setting.tokens && setting.tokens.length > 0, `${setting.id} 缺少 tokens`);
      for (const token of setting.tokens!) {
        assert.match(token, /^--[a-z0-9-]+$/, `非法 token：${token}`);
      }
    }
  }
  assert.equal(total, 43);
  // 扁平兼容列表 == 各组展开
  assert.equal(THEME_TOKEN_SETTINGS.length, 43);
  assert.deepEqual(THEME_TOKEN_SETTINGS, THEME_TOKEN_GROUPS.flatMap((g) => g.settings));
});

// ── ④ resolveThemeTokenValue：覆盖 > effectiveVars > theme.vars 优先级 ───────────
test('④ resolveThemeTokenValue：用户覆盖 > 有效变量 > 主题内置默认', () => {
  const light = getThemeById('light')!;
  const setting = THEME_TOKEN_SETTINGS.find((s) => s.id === 'accent-color')!;
  const effectiveVars = resolveEffectiveVars(light);
  // 无覆盖：取 effectiveVars（等于主题默认）
  assert.equal(
    resolveThemeTokenValue('light', setting, undefined, effectiveVars),
    effectiveVars['accent-color'],
  );
  // effectiveVars 优先于 theme.vars（构造一份与内置不同的有效变量）
  const staleVars = { ...light.vars, 'accent-color': '#00ff00' };
  assert.equal(
    resolveThemeTokenValue('light', setting, undefined, staleVars),
    '#00ff00',
  );
  // 用户覆盖最高优先
  assert.equal(
    resolveThemeTokenValue('light', setting, { light: { 'accent-color': '#ff0000' } }, effectiveVars),
    '#ff0000',
  );
  // 空串覆盖视为无覆盖，回退 effectiveVars
  assert.equal(
    resolveThemeTokenValue('light', setting, { light: { 'accent-color': '' } }, effectiveVars),
    effectiveVars['accent-color'],
  );
});

// ── ⑤ overrideKeyFor / hasThemeOverrides：组感知 + 明暗独立 ─────────────────────
test('⑤ overrideKeyFor 去前导 -- 且与存储键一致；hasThemeOverrides 按生效 id 独立', () => {
  for (const group of THEME_TOKEN_GROUPS) {
    for (const setting of group.settings) {
      const key = overrideKeyFor(setting);
      assert.equal(key, setting.id, `${setting.id} 覆盖键应等于 id`);
      assert.match(key, /^[a-z0-9-]+$/, `${setting.id} 覆盖键含非法字符：${key}`);
      assert.ok(!key.startsWith('--'), `${setting.id} 覆盖键不应含前导 --`);
    }
  }
  assert.equal(hasThemeOverrides('light', undefined), false);
  assert.equal(hasThemeOverrides('light', {}), false);
  assert.equal(hasThemeOverrides('light', { light: {} }), false);
  assert.equal(hasThemeOverrides('light', { light: { 'accent-color': '#ff0000' } }), true);
  // 明亮与深色的 overrides 互不干扰（系统模式下按生效 id 独立存储）
  assert.equal(hasThemeOverrides('dark', { light: { 'accent-color': '#ff0000' } }), false);
  assert.equal(hasThemeOverrides('dark', { dark: { 'accent-color': '#60a5fa' } }), true);
});

// ── ⑥ derivedTokenKeys：派生键集合正确区分基础键 ────────────────────────────────
test('⑥ derivedTokenKeys：含派生 token、不含基础键（code-title 为基础变量）', () => {
  const derived = derivedTokenKeys();
  for (const key of [
    'text-color', 'accent-soft', 'selected', 'hover', 'active',
    'md-h1', 'md-link', 'md-blockquote',
    'code-keyword', 'code-string', 'code-regexp',
    'accent-solid', 'on-accent', 'on-success',
    'accent-text', 'secondary-text', 'success-text',
  ]) {
    assert.ok(derived.has(key), `派生键集合缺少 ${key}`);
  }
  for (const key of ['bg-app', 'bg-document', 'text-primary', 'accent-color', 'border', 'code-title']) {
    assert.ok(!derived.has(key), `基础键 ${key} 不应出现在派生集合`);
  }
  assert.ok(derived.size > 20);
});

// ── ⑦ 对比度：正文与强调文字对文档画布达 WCAG AA ───────────────────────────────
test('⑦ 对比度报告：text-color 与 accent-text 对 bg-document 均 ≥ 4.5（AA）', () => {
  for (const id of ['light', 'dark']) {
    const theme = getThemeById(id)!;
    const bg = parseHex(theme.vars['bg-document'])!;
    const fg = parseHex(theme.vars['text-color'])!;
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= 4.5, `${id} 正文对比度不足 AA：${ratio.toFixed(2)}`);
    const accentText = parseHex(theme.vars['accent-text'])!;
    const accentRatio = contrastRatio(accentText, bg);
    assert.ok(accentRatio >= 4.5, `${id} 强调文字对比度不足 AA：${accentRatio.toFixed(2)}`);
  }
});

// ── ⑧ theme-boot-data.js 防漂移：构建期产物含新色板关键值 ───────────────────────
test('⑧ public/theme-boot-data.js：生成产物含 window.__ZEDITOR_THEME_BOOT__ 与新色板关键 hex', () => {
  const data = readSrc('../public/theme-boot-data.js');
  assert.match(data, /window\.__ZEDITOR_THEME_BOOT__/);
  assert.match(data, /Object\.freeze/);
  // 明亮 Clean Paper
  assert.match(data, /"#F5F7FA"/, 'light bg-app');
  assert.match(data, /"#2563EB"/, 'light accent-color');
  assert.match(data, /"#1E293B"/, 'light text-primary');
  // 深色 Midnight Slate
  assert.match(data, /"#111827"/, 'dark bg-app');
  assert.match(data, /"#60A5FA"/, 'dark accent-color');
  assert.match(data, /"#E5EDF7"/, 'dark text-primary');
  // 不应残留旧 Notion 色板关键值
  assert.ok(!data.includes('#2383e2'), '不应残留旧强调色 #2383e2');
  assert.ok(!data.includes('#191919'), '不应残留旧深色画布 #191919');
});

// ── ⑨ 首屏一致性：appStore 默认与 theme-boot 回退主题对齐（均为 dark）──────────
test('⑨ 首屏一致：appStore 默认 theme 与 theme-boot FALLBACK_THEME 均为 dark', () => {
  const appStore = readSrc('../src/stores/appStore.ts');
  assert.match(appStore, /theme:\s*'dark'/, 'appStore 默认主题应为 dark');
  const boot = readSrc('../public/theme-boot.js');
  assert.match(boot, /FALLBACK_THEME\s*=\s*'dark'/, 'theme-boot 回退主题应为 dark');
  // theme-boot 消费构建期色板并叠加用户覆盖，首帧即与挂载后一致
  assert.match(boot, /window\.__ZEDITOR_THEME_BOOT__/, 'theme-boot 应读取构建期色板');
  assert.match(boot, /theme_overrides/, 'theme-boot 应叠加用户覆盖');
  // index.html 在 theme-boot.js 之前加载 theme-boot-data.js
  const indexHtml = readSrc('../index.html');
  const dataIndex = indexHtml.indexOf('/theme-boot-data.js');
  const bootIndex = indexHtml.indexOf('/theme-boot.js');
  assert.ok(dataIndex !== -1 && bootIndex !== -1, 'index.html 应引入两份脚本');
  assert.ok(dataIndex < bootIndex, 'theme-boot-data.js 须在 theme-boot.js 之前加载');
});

// ── ⑩ 设置面板与控制组件接线：五组控制 + 工作台预览 + 取消回滚 + 即时预览 ───────
test('⑩ 设置面板接线：五组控制 / 工作台预览 / 取消回滚 / 切换即时预览', () => {
  const panel = readSrc('../src/components/Settings/SettingsPanel.tsx');
  for (const token of [
    'THEME_TOKEN_GROUPS', 'ThemeWorkbenchPreview', 'ThemeTokenRow',
    'resolveThemePreference', 'resolveEffectiveVars', 'hasThemeOverrides',
    'theme-effective-note', 'theme-workbench-item', 'theme-token-group',
    'updateThemeToken', 'resetThemeTokens',
  ]) {
    assert.ok(panel.includes(token), `SettingsPanel 缺少接线：${token}`);
  }
  // 取消时完整回滚主题（恢复到已保存设置，丢弃未保存覆盖预览）
  assert.match(panel, /applyThemeToDocument\(settings\.appearance\.theme/, 'handleCancel 应回滚主题');
  // 主题切换即时预览
  assert.match(panel, /applyThemeToDocument\(theme,/, '主题 select onChange 应即时预览');
  // overrides 按生效 id 存储（系统模式解析）
  assert.match(panel, /resolveThemePreference\(localSettings\.appearance\.theme\)/, 'overrides 应按生效 id 存储');
  // 不应残留旧的扁平引用
  assert.ok(!panel.includes('THEME_TOKEN_SETTINGS'), 'SettingsPanel 不应再直接引用 THEME_TOKEN_SETTINGS');

  const controls = readSrc('../src/components/Settings/ThemeSettingsControls.tsx');
  assert.ok(controls.includes('type="color"'), 'ThemeTokenRow 应含颜色选择器');
  assert.ok(controls.includes('theme-token-hex'), 'ThemeTokenRow 应含 HEX 文本输入');
  assert.match(controls, /function normalizeHex/, '应含 HEX 归一化');
  assert.ok(controls.includes('theme-workbench-preview'), '应含工作台预览容器');
  assert.ok(controls.includes('ThemeWorkbenchPreview'), '应导出工作台预览组件');
  // 工作台预览与 token 行的颜色经 settings-ui.css 消费实时主题 token（var(--…)），随主题即时联动
  const css = readSrc('../src/styles/settings-ui.css');
  assert.match(css, /\.theme-workbench-preview/, 'CSS 应含工作台预览样式');
  assert.match(css, /var\(--bg-app\)/, '预览样式应消费 --bg-app');
  assert.match(css, /var\(--accent-color\)/, '预览样式应消费 --accent-color');
  assert.match(css, /\.theme-token-group/, 'CSS 应含五组 token 容器样式');
});