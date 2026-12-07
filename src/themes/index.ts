// Zeditor 主题系统：自 v0.7.3 起收敛为「明亮 / 深色」两套主题。
// 色板参考 Notion 等成熟产品：低饱和中性色、单一强调蓝、克制的分隔线，
// 以长时间阅读与写作的舒适度优先，而非高对比度的霓虹配色。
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
 * link=accent-color、blockquote=text-secondary），因此未传 markdown 的主题渲染零变化。
 * 这些 token 由 defineTheme 派生进 vars，经现有注入管道生效。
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
  /** 同族对偶主题 id：活动栏明暗切换优先在对偶间进行。 */
  partner?: string;
  /** CSS 变量覆盖（键不带 `--`），包含全部界面 token。 */
  vars: Record<string, string>;
  syntax: ThemeSyntax;
  terminal: ThemeTerminal;
}

export const DEFAULT_LIGHT_THEME_ID = 'light';
export const DEFAULT_DARK_THEME_ID = 'dark';
export const SYSTEM_THEME = 'system';

// Notion 风格浅色：纯白画布 + 暖灰外壳（#f7f6f3），文字用暖黑 #37352f 而非纯黑，
// 边框为极浅的 #e9e9e7，强调色只用一个低饱和蓝 #2383e2。
const lightBase: Record<string, string> = {
  'bg-app': '#ffffff',
  'bg-shell': '#f7f6f3',
  'bg-panel': '#f7f6f3',
  'bg-document': '#ffffff',
  'bg-elevated': '#ffffff',
  'bg-tertiary': '#f1f1ef',
  'surface-raised': '#ffffff',
  'surface-subtle': '#f7f6f3',
  'surface-muted': '#efefed',
  'text-color': '#37352f',
  'text-primary': '#37352f',
  'text-secondary': '#6b6a67',
  'text-muted': '#8f8d8a',
  'border': '#e9e9e7',
  'border-soft': 'rgba(55, 53, 47, .06)',
  'border-strong': 'rgba(55, 53, 47, .16)',
  'hover': 'rgba(55, 53, 47, .045)',
  'active': 'rgba(55, 53, 47, .08)',
  'selected': 'rgba(35, 131, 226, .12)',
  'brand-color': '#0b6bcb',
  'accent-color': '#2383e2',
  'accent-hover': '#1a72c8',
  'accent-soft': 'rgba(35, 131, 226, .12)',
  'success-color': '#0f7b6c',
  'warning-color': '#cb912f',
  'danger-color': '#d44c47',
  'toolbar-bg': '#f7f6f3',
  'menubar-bg': '#f7f6f3',
  'tab-bg': '#f7f6f3',
  'tab-active-bg': '#ffffff',
  'statusbar-bg': '#f7f6f3',
  'code-bg': '#f7f6f3',
  'code-text': '#37352f',
  'code-title': '#0b6bcb',
  'overlay-bg': 'rgba(15, 15, 15, .20)',
  'font-reading': '"Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, serif',
};

// Notion 风格深色：近黑画布 #191919、面板 #202020、浮层 #252525；
// 文本 #e6e6e4（略暖的白），边框 #333333，强调蓝同浅色 #2383e2。
const darkBase: Record<string, string> = {
  'bg-app': '#191919',
  'bg-shell': '#202020',
  'bg-panel': '#202020',
  'bg-document': '#191919',
  'bg-elevated': '#252525',
  'bg-tertiary': '#252525',
  'surface-raised': '#252525',
  'surface-subtle': '#1f1f1f',
  'surface-muted': '#2c2c2c',
  'text-color': '#e6e6e4',
  'text-primary': '#e6e6e4',
  'text-secondary': '#a4a4a1',
  'text-muted': '#8a8a87',
  'border': '#333333',
  'border-soft': 'rgba(255, 255, 255, .06)',
  'border-strong': 'rgba(255, 255, 255, .16)',
  'hover': 'rgba(255, 255, 255, .055)',
  'active': 'rgba(255, 255, 255, .09)',
  'selected': 'rgba(35, 131, 226, .20)',
  'brand-color': '#529cca',
  'accent-color': '#2383e2',
  'accent-hover': '#4a9eeb',
  'accent-soft': 'rgba(35, 131, 226, .18)',
  'success-color': '#4dab9a',
  'warning-color': '#ffdc49',
  'danger-color': '#ff7369',
  'toolbar-bg': '#202020',
  'menubar-bg': '#202020',
  'tab-bg': '#202020',
  'tab-active-bg': '#191919',
  'statusbar-bg': '#202020',
  'code-bg': '#1f1f1f',
  'code-text': '#d4d4d2',
  'code-title': '#4a9eeb',
  'overlay-bg': 'rgba(0, 0, 0, .55)',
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

// 语法色板：浅色沿用柔和的 One Light 系，深色沿用 GitHub Dark 系，二者都以可读性为先。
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
  // 渲染完全一致，因此未传 markdown 的主题渲染零变化。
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
  background: '#f7f6f3',
  foreground: '#37352f',
  black: '#37352f',
  red: '#d44c47',
  green: '#0f7b6c',
  yellow: '#cb912f',
  blue: '#2383e2',
  magenta: '#9a6dd7',
  cyan: '#0b6bcb',
  white: '#9b9a97',
  brightBlack: '#787774',
  brightRed: '#bf3b36',
  brightGreen: '#0c6b5d',
  brightYellow: '#b07d22',
  brightBlue: '#1a72c8',
  brightMagenta: '#8557c4',
  brightCyan: '#0a5db1',
  brightWhite: '#37352f',
  ...over,
});

const darkTerminal = (over: Partial<ThemeTerminal>): ThemeTerminal => ({
  background: '#202020',
  foreground: '#e6e6e4',
  black: '#4a4a48',
  red: '#ff7369',
  green: '#4dab9a',
  yellow: '#ffdc49',
  blue: '#529cca',
  magenta: '#c58af9',
  cyan: '#5ad4c8',
  white: '#c4c4c2',
  brightBlack: '#8a8a87',
  brightRed: '#ff8a80',
  brightGreen: '#6fc7b6',
  brightYellow: '#ffe36e',
  brightBlue: '#6fb3e0',
  brightMagenta: '#d7a8ff',
  brightCyan: '#7fe8dd',
  brightWhite: '#f2f2f0',
  ...over,
});

export const THEMES: ThemeDefinition[] = [
  defineTheme(
    'light', '明亮', 'Light', 'light',
    {},
    LIGHT_SYNTAX,
    lightTerminal({}),
    'dark',
  ),
  defineTheme(
    'dark', '深色', 'Dark', 'dark',
    {},
    DARK_SYNTAX,
    darkTerminal({}),
    'light',
  ),
];

export const THEME_MAP = new Map(THEMES.map((theme) => [theme.id, theme]));

export function getThemeById(id: string): ThemeDefinition | undefined {
  return THEME_MAP.get(id);
}

/** 主题 id 对应的明暗模式（未知 id 按后缀或精确 dark 推断）。 */
export function themeModeOf(id: string): ThemeMode {
  return THEME_MAP.get(id)?.mode ?? (id === 'dark' || id.endsWith('-dark') ? 'dark' : 'light');
}
