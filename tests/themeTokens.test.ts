import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { THEMES, getThemeById } from '../src/themes/index.ts';
import { parseThemeFiles, type ThemeSourceFiles } from '../src/themes/loader.ts';
import type { ThemeManifest, ThemeMode } from '../src/themes/schema.ts';

const THEME_ROOT = 'themes/builtin';

const readTheme = (dir: string): ThemeSourceFiles => {
  const base = `${THEME_ROOT}/${dir}`;
  const manifest = readFileSync(`${base}/manifest.json`, 'utf8');
  const lightCss = existsSync(`${base}/light.css`) ? readFileSync(`${base}/light.css`, 'utf8') : undefined;
  const darkCss = existsSync(`${base}/dark.css`) ? readFileSync(`${base}/dark.css`, 'utf8') : undefined;
  const exportCss = existsSync(`${base}/export.css`) ? readFileSync(`${base}/export.css`, 'utf8') : undefined;
  return { manifest, lightCss, darkCss, exportCss };
};

/** 色值归一化：hex 转小写；rgb/rgba 按数值分量解析（0.12 与 .12、空格差异归一）。 */
const normColor = (v: string): string => {
  const s = v.trim().toLowerCase();
  const m = s.match(/^rgba?\(([^)]*)\)$/);
  if (m) {
    const parts = m[1].split(',').map((p) => {
      const n = parseFloat(p.trim());
      return Number.isFinite(n) ? String(n) : p.trim();
    });
    return parts.join(',');
  }
  return s;
};

/** 主题目录 + 模式 → 注册表 id：单模式用 manifest.id；双模式的暗侧加 -dark 后缀。 */
const registryIdFor = (manifest: ThemeManifest, mode: ThemeMode): string =>
  manifest.modes.length === 1 ? manifest.id : (mode === 'dark' ? `${manifest.id}-dark` : manifest.id);

const NEW_THEME_DIRS = ['light', 'dark'] as const;

test('注册表两套主题 id 唯一、明暗配对对称且互补', () => {
  const ids = THEMES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, '主题 id 应唯一');
  assert.equal(ids.length, 2, '仅保留明亮与深色两套主题');
  for (const theme of THEMES) {
    assert.ok(theme.mode === 'light' || theme.mode === 'dark', `${theme.id} 模式应合法`);
    if (theme.partner) {
      const partner = getThemeById(theme.partner);
      assert.ok(partner, `${theme.id} 的伙伴 ${theme.partner} 应存在于注册表`);
      assert.notEqual(partner.mode, theme.mode, `${theme.id} 与伙伴 ${theme.partner} 应明暗互补`);
      assert.equal(partner.partner, theme.id, `${theme.id} 与伙伴应互相配对`);
    }
  }
});

test('明亮↔深色主题复用 lightBase/darkBase 色值（vars={}）', () => {
  const light = getThemeById('light')!;
  const dark = getThemeById('dark')!;
  assert.equal(light.mode, 'light');
  assert.equal(dark.mode, 'dark');
  assert.equal(light.partner, 'dark');
  assert.equal(dark.partner, 'light');
  assert.equal(light.vars['bg-app'], '#F6F7F9');
  assert.equal(light.vars['accent-color'], '#2563EB');
  assert.equal(dark.vars['bg-app'], '#0F172A');
  assert.equal(dark.vars['accent-color'], '#60A5FA');
});

test('主题文件色板与注册表定义一致（防漂移）', () => {
  for (const dir of NEW_THEME_DIRS) {
    const bundle = parseThemeFiles(readTheme(dir));
    for (const mode of bundle.manifest.modes) {
      const fileVars = bundle.varsByMode[mode]!;
      const registryId = registryIdFor(bundle.manifest, mode);
      const def = getThemeById(registryId);
      assert.ok(def, `${dir}/${mode} 应映射到注册表主题 ${registryId}`);
      assert.equal(def.mode, mode, `${registryId} 的模式应与文件模式 ${mode} 一致`);
      for (const [key, value] of Object.entries(fileVars)) {
        assert.ok(key in def.vars, `${dir}/${mode} 的 --${key} 应在注册表 ${registryId} 中定义`);
        assert.equal(
          normColor(value),
          normColor(def.vars[key]),
          `${dir}/${mode} 的 --${key} 色值与注册表 ${registryId} 不一致`,
        );
      }
    }
  }
});

test('每套主题每个模式都声明核心语义 token', () => {
  const core = ['bg-app', 'bg-document', 'text-color', 'accent-color', 'border', 'brand-color'];
  for (const dir of NEW_THEME_DIRS) {
    const bundle = parseThemeFiles(readTheme(dir));
    for (const mode of bundle.manifest.modes) {
      const vars = bundle.varsByMode[mode]!;
      for (const token of core) {
        assert.ok(token in vars, `${dir}/${mode} 缺少核心 token --${token}`);
      }
    }
  }
});

test('两套主题均提供 export.css 占位（阶段 4 导出联动预留）', () => {
  for (const dir of NEW_THEME_DIRS) {
    const base = `${THEME_ROOT}/${dir}`;
    assert.ok(existsSync(`${base}/export.css`), `${dir} 应提供 export.css`);
    assert.equal(parseThemeFiles(readTheme(dir)).manifest.export, 'export.css');
  }
});
