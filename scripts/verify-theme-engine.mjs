// 主题引擎集成门（纯 Node，无 DOM）：校验主题文件包 → loader 解析 → 注册表 → 导出 CSS →
// markdown token → 正文对比度 的端到端一致性。
// 补充（不替代）单元测试（themeLoader/themeTokens/themeDesignTokens/exportTheme），
// 可挂入 pre-commit/CI 门。输出 pass/fail JSON 报告；任一检查失败时以退出码 1 结束。
// 用法：node scripts/verify-theme-engine.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseThemeFiles } from '../src/themes/loader.ts';
import { THEMES, getThemeById } from '../src/themes/index.ts';
import { buildThemeExportCss } from '../src/components/Export/exportTemplates.ts';
import { contrastRatio, parseHex } from '../src/themes/colorTokens.ts';

/** 收集检查：单项失败不中断其余，最终汇总成报告。 */
const checks = [];
const check = (name, fn) => {
  try {
    fn();
    checks.push({ name, ok: true });
  } catch (error) {
    checks.push({ name, ok: false, error: error && error.message ? error.message : String(error) });
  }
};

/** 颜色归一：hex 大小写不敏感 + rgba 去空格 + 小数归一（.12 == 0.12），与 themeTokens.test.ts 一致。 */
const normColor = (value) => String(value).trim().toLowerCase().replace(/\s+/g, '')
  .replace(/(\d*\.\d+)/g, (matched) => String(parseFloat(matched)));

const THEME_DIRS = ['light', 'dark'];

const readThemeFiles = (dir) => {
  const base = `themes/builtin/${dir}`;
  return {
    manifest: readFileSync(`${base}/manifest.json`, 'utf8'),
    lightCss: existsSync(`${base}/light.css`) ? readFileSync(`${base}/light.css`, 'utf8') : undefined,
    darkCss: existsSync(`${base}/dark.css`) ? readFileSync(`${base}/dark.css`, 'utf8') : undefined,
    exportCss: existsSync(`${base}/export.css`) ? readFileSync(`${base}/export.css`, 'utf8') : undefined,
  };
};

// 1. 两套主题文件包能被 loader 解析校验（manifest 格式 / CSS 安全 / 体积 / 模式对应）。
const bundles = {};
for (const dir of THEME_DIRS) {
  check(`主题文件包解析：${dir}`, () => {
    bundles[dir] = parseThemeFiles(readThemeFiles(dir));
  });
}

// 2. 注册表完整性：仅保留「明亮 / 深色」两套主题。
check('注册表含 明亮/深色 两套主题', () => {
  for (const id of ['light', 'dark']) {
    assert.ok(getThemeById(id), `注册表缺少主题：${id}`);
  }
  assert.equal(THEMES.length, 2, `注册表应有 2 个主题，实际 ${THEMES.length}`);
});

// 3. 文件 ↔ 注册表全部基础 token 一致（防文件与注册表漂移）。
const KEY_TOKENS = [
  'bg-app', 'bg-shell', 'bg-panel', 'bg-document', 'bg-elevated', 'bg-tertiary',
  'surface-raised', 'surface-subtle', 'surface-muted',
  'text-primary', 'text-secondary', 'text-muted', 'text-color',
  'border', 'border-strong', 'brand-color', 'accent-color', 'accent-hover',
  'success-color', 'warning-color', 'danger-color', 'info-color',
  'code-bg', 'code-text', 'code-title',
];
const registryIdFor = (bundle, mode) => {
  const manifest = bundle.manifest;
  if (manifest.modes.length === 1) return manifest.id;
  return mode === 'dark' ? `${manifest.id}-dark` : manifest.id;
};
for (const dir of THEME_DIRS) {
  for (const mode of ['light', 'dark']) {
    check(`文件↔注册表一致：${dir}/${mode}`, () => {
      const bundle = bundles[dir];
      if (!bundle) return; // 上一步解析失败，跳过
      const fileVars = bundle.varsByMode[mode];
      if (!fileVars) return; // 该模式无文件，跳过
      const regId = registryIdFor(bundle, mode);
      const reg = getThemeById(regId);
      assert.ok(reg, `注册表缺少：${regId}`);
      for (const key of KEY_TOKENS) {
        if (!(key in fileVars)) continue; // 文件未声明该 token，跳过
        assert.ok(key in reg.vars, `${dir}/${mode}：注册表缺少 --${key}`);
        assert.equal(normColor(reg.vars[key]), normColor(fileVars[key]), `${dir}/${mode}：--${key} 值不一致`);
      }
    });
  }
}

// 4. 导出 CSS 生成：已知主题产出合法 .export-document CSS，未知主题返回 null，且无危险内容。
check('导出 CSS 生成', () => {
  for (const id of ['light', 'dark']) {
    const css = buildThemeExportCss(id);
    assert.ok(css && css.includes('.export-document'), `导出 CSS 缺失或非法：${id}`);
    assert.ok(!/@import|javascript:|<script|url\(/i.test(css), `导出 CSS 含危险内容：${id}`);
  }
  assert.equal(buildThemeExportCss('nonexistent-theme'), null, '未知主题应返回 null');
});

// 5. Markdown 渲染层 token：两套主题均派生完整 md-h1..h6 / md-link / md-blockquote。
check('Markdown 渲染层 token', () => {
  for (const id of ['light', 'dark']) {
    const theme = getThemeById(id);
    const tokens = ['md-h1', 'md-h2', 'md-h3', 'md-h4', 'md-h5', 'md-h6', 'md-link', 'md-blockquote'];
    assert.ok(tokens.every((key) => theme.vars[key]), `${id} 缺少 md token`);
    assert.ok(parseHex(theme.vars['md-link']), `${id} md-link 应为合法 hex`);
  }
});

// 6. 全文本类与语法色对比度 AA：正文/次级/弱化/状态文字及全部 11 语法色均须为 6 位 hex 且 ≥ 4.5:1。
check('全文本与语法色对比度 AA', () => {
  const docTextTokens = [
    'text-color', 'text-secondary', 'accent-text', 'success-text', 'warning-text', 'danger-text',
    'code-keyword', 'code-string', 'code-comment', 'code-number', 'code-operator',
    'code-function', 'code-variable', 'code-type', 'code-tag', 'code-attribute', 'code-regexp',
  ];
  let checked = 0;
  for (const theme of THEMES) {
    const bg = parseHex(theme.vars['bg-document'] || '');
    assert.ok(bg, `${theme.id} bg-document 必须为合法 6 位 hex`);
    for (const token of docTextTokens) {
      const fg = parseHex(theme.vars[token] || '');
      assert.ok(fg, `${theme.id} --${token} 必须为合法 6 位 hex（实际：${theme.vars[token]}）`);
      const ratio = contrastRatio(fg, bg);
      assert.ok(ratio >= 4.5, `${theme.id} --${token} 对 bg-document 对比度 ${ratio.toFixed(2)}:1 < 4.5:1`);
      checked += 1;
    }
    const panelBg = parseHex(theme.vars['bg-panel'] || '');
    assert.ok(panelBg, `${theme.id} bg-panel 必须为合法 6 位 hex`);
    for (const token of ['secondary-text', 'muted-text']) {
      const fg = parseHex(theme.vars[token] || '');
      assert.ok(fg, `${theme.id} --${token} 必须为合法 6 位 hex`);
      const ratio = contrastRatio(fg, panelBg);
      assert.ok(ratio >= 4.5, `${theme.id} --${token} 对 bg-panel 对比度 ${ratio.toFixed(2)}:1 < 4.5:1`);
      checked += 1;
    }
  }
  assert.ok(checked >= 38, `参与对比度检查的色对过少（${checked}）`);
});

// 7. 明暗配对对称与互补检查。
check('明暗配对对称互补', () => {
  for (const theme of THEMES) {
    assert.ok(theme.partner, `${theme.id} 缺少对偶主题 partner`);
    const partner = getThemeById(theme.partner);
    assert.ok(partner, `${theme.id} 的对偶主题 ${theme.partner} 不存在`);
    assert.notEqual(partner.mode, theme.mode, `${theme.id} 与 ${partner.id} 应明暗互补`);
    assert.equal(partner.partner, theme.id, `${theme.id} 与 ${partner.id} 应互为对偶`);
  }
});

// 汇总并输出报告。
const passed = checks.filter((item) => item.ok).length;
const failed = checks.filter((item) => !item.ok);
const report = {
  node: process.version,
  platform: process.platform,
  total: checks.length,
  passed,
  failed: failed.length,
  failures: failed,
  verdict: failed.length === 0 ? 'PASS' : 'FAIL',
};
console.log(JSON.stringify(report, null, 2));
if (failed.length > 0) process.exit(1);
