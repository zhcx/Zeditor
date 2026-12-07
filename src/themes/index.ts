// Zeditor 主题系统：6 套旗舰配色方案（阶段 1 起仅保留此 6 套）。
// 命名与分组参考 Morz / ColaMD 主题体系，并结合各主题的官方/社区色板：
//   浅色：Ocean Blue、纸张(Paper)、蓝晶(Blue Topaz)
//   深色：Midnight、纸张(Paper Dark)、蓝晶(Blue Topaz Dark)
//
// 每套主题包含三部分，覆盖全部界面元素：
//   vars    — UI 变量（键不带 `--`）：编辑器/侧边栏/标签栏/状态栏/按钮/输入框/弹窗/滚动条等
//   syntax  — 语法高亮（关键字/字符串/注释/函数/变量/类型/数字/运算符/标签/属性/正则）
//   terminal— 终端 ANSI 16 色 + 前后景（供终端与类终端输出使用）
// 编辑器画布细节（背景/前景/行号/当前行/选区/光标/括号匹配/缩进线/查找高亮等）
// 由 vars 派生注入 Monaco 主题（见 ./monaco.ts），预览代码块经 --code-* 变量自动跟随。

import { accessibleSolidColor, accessibleTextColor, readableForeground } from './colorTokens.ts';

export type ThemeMode = 'light' | 'dark';

export interface ThemeSyntax {
  keyword: string;
  string: string;
  comment: string;
  number: string;
  operator: string;
  function: string;
  variable: string;
  type: string;
  tag: string;
  attribute: string;
  regexp: string;
}

/**
 * Markdown 渲染层 token（--md-*）：标题梯度与正文强调色。
 * 缺省值与既有 .preview-document 渲染完全一致（h1-h4=text-color、h5-h6=text-secondary、
 * link=accent-color、blockquote=text-secondary），因此未传 markdown 的主题渲染零变化；
 * Blue Topaz 等可覆盖出标题梯度。这些 token 由 defineTheme 派生进 vars，经现有注入管道生效。
 */
export interface ThemeMarkdown {
  h1?: string;
  h2?: string;
  h3?: string;
  h4?: string;
  h5?: string;
  h6?: string;
  /** 正文链接色；缺省=accent-color。 */
  link?: string;
  /** 引用块文字色；缺省=text-secondary。 */
  blockquote?: string;
}

export interface ThemeTerminal {
  background: string;
  foreground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

export interface ThemeDefinition {
  id: string;
  /** 中文显示名（菜单/设置）。 */
  label: string;
  /** 英文/原名（括号标注）。 */
  labelEn: string;
  mode: ThemeMode;
  /** 同族对偶主题 id：活动栏明暗切换优先在对偶间进行（仅旗舰主题成对）。 */
  partner?: string;
  /** CSS 变量覆盖（键不带 `--`），包含全部界面 token。 */
  vars: Record<string, string>;
  syntax: ThemeSyntax;
  terminal: ThemeTerminal;
}

export const DEFAULT_LIGHT_THEME_ID = 'ocean-blue';
export const DEFAULT_DARK_THEME_ID = 'midnight';
export const SYSTEM_THEME = 'system';

const lightBase: Record<string, string> = {
  'bg-app': '#f7f8fa',
  'bg-shell': '#eef1f5',
  'bg-panel': '#eef1f5',
  'bg-document': '#ffffff',
  'bg-elevated': '#ffffff',
  'bg-tertiary': '#e7ebf1',
  'surface-raised': '#ffffff',
  'surface-subtle': '#f4f6f9',
  'surface-muted': '#e9edf3',
  'text-color': '#202938',
  'text-primary': '#202938',
  'text-secondary': '#667085',
  'text-muted': '#98a2b3',
  'border': '#e2e6ed',
  'border-soft': 'rgba(32, 41, 56, .06)',
  'border-strong': 'rgba(32, 41, 56, .15)',
  'hover': 'rgba(32, 41, 56, .045)',
  'active': 'rgba(32, 41, 56, .08)',
  'selected': 'rgba(53, 106, 230, .12)',
  'brand-color': '#173e7a',
  'accent-color': '#356ae6',
  'accent-hover': '#2858c7',
  'accent-soft': 'rgba(53, 106, 230, .12)',
  'success-color': '#249b68',
  'warning-color': '#d99a24',
  'danger-color': '#d94b55',
  'toolbar-bg': '#eef1f5',
  'menubar-bg': '#eef1f5',
  'tab-bg': '#eef1f5',
  'tab-active-bg': '#ffffff',
  'statusbar-bg': '#eef1f5',
  'code-bg': '#f1f3f6',
  'code-text': '#344054',
  'code-title': '#356ae6',
  'overlay-bg': 'rgba(23, 32, 48, .28)',
  'font-reading': '"Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, serif',
};

const darkBase: Record<string, string> = {
  'bg-app': '#171b22',
  'bg-shell': '#1d232d',
  'bg-panel': '#1d232d',
  'bg-document': '#202733',
  'bg-elevated': '#27303d',
  'bg-tertiary': '#27303d',
  'surface-raised': '#27303d',
  'surface-subtle': '#1c222c',
  'surface-muted': '#303947',
  'text-color': '#e6ebf2',
  'text-primary': '#e6ebf2',
  'text-secondary': '#a0aaba',
  'text-muted': '#7f8a9e',
  'border': '#303947',
  'border-soft': 'rgba(230, 235, 242, .08)',
  'border-strong': 'rgba(230, 235, 242, .16)',
  'hover': 'rgba(230, 235, 242, .06)',
  'active': 'rgba(230, 235, 242, .10)',
  'selected': 'rgba(110, 168, 254, .18)',
  'brand-color': '#6ea8fe',
  'accent-color': '#6ea8fe',
  'accent-hover': '#8bbaff',
  'accent-soft': 'rgba(110, 168, 254, .15)',
  'success-color': '#3fb982',
  'warning-color': '#e5ae55',
  'danger-color': '#f07178',
  'toolbar-bg': '#1d232d',
  'menubar-bg': '#1d232d',
  'tab-bg': '#1d232d',
  'tab-active-bg': '#202733',
  'statusbar-bg': '#1d232d',
  'code-bg': '#1b222c',
  'code-text': '#d7deea',
  'code-title': '#8bbaff',
  'overlay-bg': 'rgba(8, 12, 17, .55)',
  'font-reading': '"Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, serif',
};

/** syntax token → 预览代码块对应的 CSS 变量（键不带 `--`）。 */
const SYNTAX_TO_CODE_VAR: Record<keyof ThemeSyntax, string> = {
  keyword: 'code-keyword',
  string: 'code-string',
  comment: 'code-comment',
  number: 'code-number',
  operator: 'code-operator',
  function: 'code-function',
  variable: 'code-variable',
  type: 'code-type',
  tag: 'code-tag',
  attribute: 'code-attribute',
  regexp: 'code-regexp',
};

// 旗舰语法色板：Ocean Blue / Midnight / Paper / Blue Topaz 四套新主题共用（浅色版/深色版）。
// Ocean Blue / Midnight 等旗舰主题共用此语法色板；改动时须同步 themes/builtin/* 与 monaco 派生。
const LIGHT_SYNTAX: ThemeSyntax = {
  keyword: '#a626a4', string: '#3d7b3c', comment: '#686e77', number: '#a05e01',
  operator: '#626f84', function: '#3868d2', variable: '#bc473c', type: '#936501',
  tag: '#207e36', attribute: '#6f42c1', regexp: '#3d7b3c',
};
const DARK_SYNTAX: ThemeSyntax = {
  keyword: '#ff7b72', string: '#a5d6ff', comment: '#8b949e', number: '#ffa657',
  operator: '#79c0ff', function: '#d2a8ff', variable: '#79c0ff', type: '#56d4dd',
  tag: '#7ee787', attribute: '#79c0ff', regexp: '#a5d6ff',
};

function defineTheme(
  id: string,
  label: string,
  labelEn: string,
  mode: ThemeMode,
  vars: Record<string, string>,
  syntax: ThemeSyntax,
  terminal: ThemeTerminal,
  partner?: string,
  markdown?: ThemeMarkdown,
): ThemeDefinition {
  const merged: Record<string, string> = { ...(mode === 'dark' ? darkBase : lightBase), ...vars };
  // 预览代码块（--code-*）统一由 syntax 派生：编辑器（Monaco）与预览的语法
  // 配色因此永远一致，不会因两处手工维护而漂移。
  for (const [token, varKey] of Object.entries(SYNTAX_TO_CODE_VAR)) {
    merged[varKey] = syntax[token as keyof ThemeSyntax];
  }
  // Markdown 渲染层（--md-*）：标题梯度与正文强调。缺省值与既有 .preview-document
  // 渲染完全一致（h1-h4=text-color、h5=text-secondary、h6=text-color 继承、
  // link=accent-color、blockquote=text-secondary），因此未传 markdown 的主题渲染零变化；
  // Blue Topaz 等可覆盖出标题梯度。经现有注入管道进入 <html> 行内变量，无需改动注入逻辑。
  merged['md-h1'] = markdown?.h1 ?? merged['text-color'];
  merged['md-h2'] = markdown?.h2 ?? merged['text-color'];
  merged['md-h3'] = markdown?.h3 ?? merged['text-color'];
  merged['md-h4'] = markdown?.h4 ?? merged['text-color'];
  merged['md-h5'] = markdown?.h5 ?? merged['text-secondary'];
  merged['md-h6'] = markdown?.h6 ?? merged['text-color'];
  merged['md-link'] = markdown?.link ?? merged['accent-color'];
  merged['md-blockquote'] = markdown?.blockquote ?? merged['text-secondary'];
  const accent = merged['accent-color'];
  const surface = merged['bg-document'];
  merged['accent-solid'] = accessibleSolidColor(accent);
  merged['accent-solid-hover'] = accessibleSolidColor(merged['accent-hover']);
  merged['on-accent'] = readableForeground(merged['accent-solid']);
  merged['on-success'] = readableForeground(merged['success-color']);
  merged['on-warning'] = readableForeground(merged['warning-color']);
  merged['on-danger'] = readableForeground(merged['danger-color']);
  merged['accent-text'] = accessibleTextColor(accent, surface, mode);
  merged['secondary-text'] = accessibleTextColor(merged['text-secondary'], merged['bg-panel'], mode);
  merged['muted-text'] = accessibleTextColor(merged['text-muted'], merged['bg-panel'], mode);
  merged['success-text'] = accessibleTextColor(merged['success-color'], surface, mode);
  merged['warning-text'] = accessibleTextColor(merged['warning-color'], surface, mode);
  merged['danger-text'] = accessibleTextColor(merged['danger-color'], surface, mode);
  return {
    id,
    label,
    labelEn,
    mode,
    partner,
    vars: merged,
    syntax,
    terminal,
  };
}

const lightTerminal = (over: Partial<ThemeTerminal>): ThemeTerminal => ({
  background: '#f1f3f6',
  foreground: '#3d4652',
  black: '#24292f',
  red: '#cf222e',
  green: '#116329',
  yellow: '#9a6700',
  blue: '#0969da',
  magenta: '#8250df',
  cyan: '#1b7c83',
  white: '#6e7781',
  brightBlack: '#57606a',
  brightRed: '#a40e26',
  brightGreen: '#197b35',
  brightYellow: '#926100',
  brightBlue: '#1a6dc9',
  brightMagenta: '#7e5abf',
  brightCyan: '#277487',
  brightWhite: '#656c73',
  ...over,
});

const darkTerminal = (over: Partial<ThemeTerminal>): ThemeTerminal => ({
  background: '#242932',
  foreground: '#ced5de',
  black: '#484f58',
  red: '#ff7b72',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#58a6ff',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#b1bac4',
  brightBlack: '#8b919a',
  brightRed: '#ffa198',
  brightGreen: '#56d347',
  brightYellow: '#e3b341',
  brightBlue: '#79c0ff',
  brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd',
  brightWhite: '#f0f6fc',
  ...over,
});

export const THEMES: ThemeDefinition[] = [
  // ─────────────────────────── Morz 对标新主题（阶段 1） ───────────────────────────
  // Ocean Blue / Midnight / Paper / Blue Topaz 四套基础主题。旗舰对 Ocean Blue↔Midnight
  // 共享 lightBase/darkBase 色值（vars={}）；Paper / Blue Topaz 用独立色板。
  // 规范产物在 themes/builtin/*，themeTokens.test.ts 校验文件色板与注册表一致（防漂移）。
  defineTheme(
    'ocean-blue', 'Ocean Blue', 'Ocean Blue', 'light',
    {},
    LIGHT_SYNTAX,
    lightTerminal({}),
    'midnight',
  ),
  defineTheme(
    'midnight', 'Midnight', 'Midnight', 'dark',
    {},
    DARK_SYNTAX,
    darkTerminal({}),
    'ocean-blue',
  ),
  defineTheme(
    'paper', '纸张', 'Paper', 'light',
    {
      'bg-app': '#f4f0e6', 'bg-shell': '#ece7d9', 'bg-document': '#fbf9f4', 'bg-elevated': '#fbf9f4',
      'text-color': '#302d29', 'text-primary': '#302d29', 'text-secondary': '#5f574c', 'text-muted': '#8a8071',
      'border': '#ddd6c5', 'border-strong': 'rgba(48, 45, 41, .16)',
      'brand-color': '#8a3320', 'accent-color': '#a53f2b', 'accent-hover': '#8a3320', 'accent-soft': 'rgba(165, 63, 43, .12)',
      'success-color': '#4a7a4f', 'warning-color': '#b8862b', 'danger-color': '#b5443a',
      'code-bg': '#f0ebdd', 'code-text': '#4a4439',
      'tab-active-bg': '#fbf9f4', 'statusbar-bg': '#ece7d9',
    },
    LIGHT_SYNTAX,
    lightTerminal({}),
    'paper-dark',
  ),
  defineTheme(
    'paper-dark', '纸张', 'Paper', 'dark',
    {
      'bg-app': '#1f1c17', 'bg-shell': '#262219', 'bg-document': '#2a251d', 'bg-elevated': '#322c22',
      'text-color': '#e8e2d6', 'text-primary': '#e8e2d6', 'text-secondary': '#b0a794', 'text-muted': '#857b68',
      'border': '#3a3327', 'border-strong': 'rgba(232, 226, 214, .16)',
      'brand-color': '#d98873', 'accent-color': '#c9705a', 'accent-hover': '#d98873', 'accent-soft': 'rgba(201, 112, 90, .16)',
      'success-color': '#6fa072', 'warning-color': '#d4a94e', 'danger-color': '#d97a6c',
      'code-bg': '#241f18', 'code-text': '#d8d0c0',
      'tab-active-bg': '#2a251d', 'statusbar-bg': '#262219',
    },
    DARK_SYNTAX,
    darkTerminal({}),
    'paper',
  ),
  defineTheme(
    'blue-topaz', '蓝晶', 'Blue Topaz', 'light',
    {
      'bg-app': '#f5f7fb', 'bg-shell': '#eaeef6', 'bg-document': '#ffffff', 'bg-elevated': '#ffffff',
      'text-color': '#1e2a3a', 'text-primary': '#1e2a3a', 'text-secondary': '#5a6b82', 'text-muted': '#8b98ab',
      'border': '#dce3ef', 'border-strong': 'rgba(30, 42, 58, .15)',
      'brand-color': '#1e5fa8', 'accent-color': '#2f7fd1', 'accent-hover': '#1e5fa8', 'accent-soft': 'rgba(47, 127, 209, .12)',
      'success-color': '#2b8a5f', 'warning-color': '#cf9a2e', 'danger-color': '#d24b52',
      'code-bg': '#eef2f8', 'code-text': '#33475e',
      'tab-active-bg': '#ffffff', 'statusbar-bg': '#eaeef6',
    },
    LIGHT_SYNTAX,
    lightTerminal({}),
    'blue-topaz-dark',
    {
      // 蓝晶浅色标题梯度：品牌蓝→石板蓝，全部对 #ffffff 保持可读对比（≥4.5:1）。
      h1: '#1e5fa8', h2: '#28629e', h3: '#316285', h4: '#3d5a6e', h5: '#4a5568', h6: '#5a6b82',
      link: '#1e5fa8',
    },
  ),
  defineTheme(
    'blue-topaz-dark', '蓝晶', 'Blue Topaz', 'dark',
    {
      'bg-app': '#141a24', 'bg-shell': '#1a2230', 'bg-document': '#1e2735', 'bg-elevated': '#26303f',
      'text-color': '#dce4f0', 'text-primary': '#dce4f0', 'text-secondary': '#9fb0c8', 'text-muted': '#7385a0',
      'border': '#2c3a4f', 'border-strong': 'rgba(220, 228, 240, .16)',
      'brand-color': '#6db3f2', 'accent-color': '#4f9ae8', 'accent-hover': '#6db3f2', 'accent-soft': 'rgba(79, 154, 232, .16)',
      'success-color': '#43a878', 'warning-color': '#dcb15a', 'danger-color': '#e07078',
      'code-bg': '#18202c', 'code-text': '#cdd8e8',
      'tab-active-bg': '#1e2735', 'statusbar-bg': '#1a2230',
    },
    DARK_SYNTAX,
    darkTerminal({}),
    'blue-topaz',
    {
      // 蓝晶深色标题梯度：绿→青→蓝→紫（参考 Morz Blue Topaz 签名），亮色对深色背景可读。
      h1: '#6fcf97', h2: '#56c8d8', h3: '#6db3f2', h4: '#8b9ff0', h5: '#a78bfa', h6: '#9fb0c8',
      link: '#6db3f2',
    },
  ),
];

export const THEME_MAP = new Map(THEMES.map((theme) => [theme.id, theme]));

export function getThemeById(id: string): ThemeDefinition | undefined {
  return THEME_MAP.get(id);
}

/** 主题 id 对应的明暗模式（未知 id 按后缀推断）。 */
export function themeModeOf(id: string): ThemeMode {
  return THEME_MAP.get(id)?.mode ?? (id.endsWith('-dark') ? 'dark' : 'light');
}
