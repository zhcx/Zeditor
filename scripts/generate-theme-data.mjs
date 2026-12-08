// 主题数据生成器（任务书阶段 2/8：构建期生成静态主题数据，杜绝多套色板漂移）。
//
// 唯一来源：src/themes/index.ts 的注册表（THEMES）。本脚本从注册表派生：
//   1. src/styles/main.css 的 :root / [data-theme$="-dark"] 色块（标记区替换）；
//   2. themes/builtin/{light,dark}/{light,dark}.css 镜像（themeTokens.test.ts 防漂移校验）；
//   3. public/theme-boot-data.js —— 首帧垫片的完整色板数据（theme-boot.js 消费）；
//   4. themes/builtin/{light,dark}/manifest.json 的描述文案（同步新色板）。
//
// 任何色板改动只改注册表，然后 `npm run generate:theme` 重新生成本文件全部产物。
// 幂等：可重复运行，结果一致。
//
// 运行：node scripts/generate-theme-data.mjs（Node ≥ 22.12，类型剥离直接 import .ts）。

import { readFileSync, writeFileSync } from 'node:fs';
import { THEMES } from '../src/themes/index.ts';

const COLOR_VALUE = /^#[0-9a-fA-F]{3,8}$|^rgba?\(/;

// main.css 使用的别名变量（var() 链接到源 token）。主题块只需覆盖源变量，
// 别名自动跟随。生成时置于字面色板之后。
const ALIASES = [
  ['bg-primary', 'var(--bg-app)'],
  ['bg-secondary', 'var(--bg-panel)'],
  ['bg-hover', 'var(--hover)'],
  ['bg-input', 'var(--bg-elevated)'],
  ['bg-editor', 'var(--bg-document)'],
  ['surface-primary', 'var(--bg-panel)'],
  ['surface-secondary', 'var(--bg-elevated)'],
  ['surface-hover', 'var(--bg-hover)'],
  ['surface-selected', 'var(--selected)'],
  ['border-color', 'var(--border)'],
  ['border-primary', 'var(--border-color)'],
  ['hairline', 'var(--border-soft)'],
  ['accent', 'var(--accent-color)'],
  ['accent-light', 'var(--accent-soft)'],
  ['accent-warm', 'var(--accent-color)'],
  ['accent-warm-light', 'var(--accent-soft)'],
  ['error-color', 'var(--danger-color)'],
  ['text-danger', 'var(--danger-text)'],
  ['button-text', 'var(--on-accent)'],
];

/** 渲染变量声明块。colorOnly=true 时只输出 hex/rgba 色值（过滤字体栈等非色 token）。 */
function renderVars(vars, { colorOnly = false, aliases = false } = {}) {
  const lines = [];
  for (const [key, value] of Object.entries(vars)) {
    if (colorOnly && !COLOR_VALUE.test(value.trim())) continue;
    lines.push(`  --${key}: ${value};`);
  }
  if (aliases) for (const [key, value] of ALIASES) lines.push(`  --${key}: ${value};`);
  return lines.join('\n');
}

/**
 * 替换 main.css 中 openAnchor 之后、closeAnchor 之前的色块内容。
 * closeAnchor 本身（含）保留。幂等：重复运行结果一致。
 */
function replaceColorRegion(css, openAnchor, closeAnchor, content, label) {
  const openIdx = css.indexOf(openAnchor);
  if (openIdx < 0) throw new Error(`[theme-gen] main.css 缺少 ${label} 起点锚点: ${openAnchor}`);
  const closeIdx = css.indexOf(closeAnchor, openIdx + openAnchor.length);
  if (closeIdx < 0) throw new Error(`[theme-gen] main.css 缺少 ${label} 终点锚点: ${closeAnchor}`);
  const head = css.slice(0, openIdx + openAnchor.length);
  const tail = css.slice(closeIdx);
  return `${head}\n${content}\n\n${tail}`;
}

const GENERATED_BANNER =
  '/* 由 scripts/generate-theme-data.mjs 从 src/themes/index.ts 生成 —— 请勿手改。\n   改色板请编辑注册表后运行 `npm run generate:theme`。 */';

function main() {
  const light = THEMES.find((t) => t.id === 'light');
  const dark = THEMES.find((t) => t.id === 'dark');
  if (!light || !dark) throw new Error('[theme-gen] 注册表缺少 light/dark 主题');

  // ── 1. main.css 色块 ──
  const mainCssPath = 'src/styles/main.css';
  let mainCss = readFileSync(mainCssPath, 'utf8');
  // main.css 只注入色值 token（含 overlay-bg 等 rgba）；字体栈等非色 token 保持手写，
  // 运行时 apply.ts 仍会注入完整 theme.vars 覆盖样式表，故字体以注册表为准。
  const lightBlock = `${GENERATED_BANNER}\n  /* THEME_TOKENS:LIGHT */\n${renderVars(light.vars, { colorOnly: true, aliases: true })}`;
  const darkBlock = `${GENERATED_BANNER}\n  /* THEME_TOKENS:DARK */\n${renderVars(dark.vars, { colorOnly: true, aliases: true })}`;
  mainCss = replaceColorRegion(
    mainCss,
    ':root {',
    '  --shadow-xs:',
    lightBlock,
    'light',
  );
  mainCss = replaceColorRegion(
    mainCss,
    ':is([data-theme$="-dark"], [data-theme="dark"]) {',
    '  --shadow-xs:',
    darkBlock,
    'dark',
  );
  writeFileSync(mainCssPath, mainCss, 'utf8');
  console.log('[theme-gen] src/styles/main.css 色块已更新（:root / dark）。');

  // ── 2. builtin 镜像 CSS（仅色值，供 themeTokens.test.ts 防漂移校验）──
  const builtinLightCss = `/* 明亮主题 Clean Paper 色板镜像（规范产物）。由 scripts/generate-theme-data.mjs 生成，\n   themeTokens.test.ts 校验其与 src/themes/index.ts 注册表一致；请勿手改。 */\n:root {\n${renderVars(light.vars, { colorOnly: true })}\n}\n`;
  const builtinDarkCss = `/* 深色主题 Midnight Slate 色板镜像（规范产物）。由 scripts/generate-theme-data.mjs 生成，\n   themeTokens.test.ts 校验其与 src/themes/index.ts 注册表一致；请勿手改。 */\n:root {\n${renderVars(dark.vars, { colorOnly: true })}\n}\n`;
  writeFileSync('themes/builtin/light/light.css', builtinLightCss, 'utf8');
  writeFileSync('themes/builtin/dark/dark.css', builtinDarkCss, 'utf8');
  console.log('[theme-gen] themes/builtin/{light,dark}/*.css 镜像已更新。');

  // ── 3. 首帧垫片数据（完整解析色板，theme-boot.js 消费）──
  const serialize = (vars) =>
    '{\n' +
    Object.entries(vars)
      .map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
      .join(',\n') +
    '\n  }';
  const bootData =
    `// 由 scripts/generate-theme-data.mjs 从 src/themes/index.ts 生成 —— 请勿手改。\n` +
    `// 首帧（CSS/React 绘制前）注入的完整主题色板，消除 theme-boot.js 独立维护色板的漂移。\n` +
    `window.__ZEDITOR_THEME_BOOT__ = Object.freeze({\n` +
    `  light: Object.freeze(${serialize(light.vars)}),\n` +
    `  dark: Object.freeze(${serialize(dark.vars)}),\n` +
    `});\n`;
  writeFileSync('public/theme-boot-data.js', bootData, 'utf8');
  console.log('[theme-gen] public/theme-boot-data.js 已更新。');

  // ── 4. manifest 描述同步 ──
  const updateManifest = (dir, description) => {
    const path = `themes/builtin/${dir}/manifest.json`;
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    manifest.description = description;
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  };
  updateManifest(
    'light',
    '明亮 Clean Paper：冷调纸白画布（#FFFFFF）、石板灰外壳（#F3F5F8）、石板黑正文（#1E293B）与蓝色强调（#2563EB），适合长时间阅读与写作；与「深色」主题配对。',
  );
  updateManifest(
    'dark',
    '深色 Midnight Slate：深夜蓝灰外壳（#151E2D）、画布（#111827）、高可读浅文本（#E5EDF7）与亮蓝强调（#60A5FA），暗光环境低视觉负担；与「明亮」主题配对。',
  );
  console.log('[theme-gen] themes/builtin/{light,dark}/manifest.json 描述已同步。');
  console.log('[theme-gen] 完成。');
}

main();
