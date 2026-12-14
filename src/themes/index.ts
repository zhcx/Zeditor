// Zeditor 主题系统：「明亮 / 深色」两套主题的唯一来源（single source of truth）。
//
// 配色定位：Professional Minimalism + Warm Neutral + Blue Accent。
//   明亮 Clean Paper     —— 冷调纸白画布、石板灰中性色、蓝色强调 #2563EB。
//   深色 Midnight Slate  —— 深夜蓝灰外壳、高可读浅文本、亮蓝强调 #60A5FA。
//
// 数据架构（任务书阶段 2）：
//   ThemeDefinition(baseVars + syntax + markdown + terminal)
//     → deriveThemeVars(base, syntax, markdown, mode)   纯函数派生管道
//     → Effective Tokens（vars = 基础 + 派生）
//     → Runtime（apply.ts 注入 CSS / monaco.ts 编辑器 / Markdown 预览共用 code-*、md-*）
//
// 派生管道必须可重放：apply.ts 在合并用户 overrides 后重新调用 deriveThemeVars，
// 因此「改 accent-color 会联动重算 accent-solid/on-accent/accent-text」，
// 而用户对派生键（md-*、code-语法色）的直接覆盖在重算后回写、不被冲掉。
//
// 构建期：scripts/generate-theme-data.mjs 从本文件生成
//   public/theme-boot.js（首帧垫片，内嵌全量 vars）、
//   themes/builtin/{light,dark}/*.css（镜像）、
//   src/styles/main.css 的标记色块（:root / dark）。
// 任何色板改动只改这里，其余产物重新生成，杜绝多套色板漂移。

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
 * 这些 token 由 deriveThemeVars 派生进 vars，经现有注入管道生效。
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
  /** 派生前的基础色板（键不带 `--`）。overrides 重算派生时的输入。 */
  baseVars: Record<string, string>;
  /** CSS 变量（键不带 `--`）= 基础 + 派生，含全部界面 token。 */
  vars: Record<string, string>;
  syntax: ThemeSyntax;
  terminal: ThemeTerminal;
  /** Markdown 渲染层缺省覆盖（可选）。 */
  markdown?: ThemeMarkdown;
}

export const DEFAULT_LIGHT_THEME_ID = 'light';
export const DEFAULT_DARK_THEME_ID = 'dark';
export const SYSTEM_THEME = 'system';

// ── 明亮 Clean Paper ─────────────────────────────────────────────
// 中性纸白：画布纯白 #FFFFFF，外壳 #F6F7F9 与侧栏 #F8F9FB 形成克制层级，
// 文字 #1E293B 石板黑、弱化文字 #5B6B80（面板上对比度 > 5.1:1），强调蓝 #2563EB。
const lightBase: Record<string, string> = {
  'bg-app': '#F6F7F9',
  'bg-shell': '#F2F4F7',
  'bg-panel': '#F8F9FB',
  'bg-document': '#FFFFFF',
  'bg-elevated': '#FFFFFF',
  'bg-tertiary': '#ECEFF4',
  'surface-raised': '#FFFFFF',
  'surface-subtle': '#F8F9FB',
  'surface-muted': '#ECEFF4',
  'text-primary': '#1E293B',
  'text-secondary': '#475569',
  'text-muted': '#5B6B80',
  'border': '#DFE4EC',
  'border-strong': '#B8C3D2',
  'brand-color': '#1D4ED8',
  'accent-color': '#2563EB',
  'accent-hover': '#1D4ED8',
  'success-color': '#16803C',
  'warning-color': '#B66A16',
  'danger-color': '#C24150',
  'info-color': '#2563EB',
  'code-bg': '#F1F4F8',
  'code-text': '#1E293B',
  'code-title': '#1D4ED8',
  'overlay-bg': 'rgba(15, 23, 42, .28)',
  'font-reading': '"Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, serif',
};

// ── 深色 Midnight Slate ──────────────────────────────────────────
// 四级深色色阶：外壳 #0F172A → 侧栏外壳 #131C2E → 写作画布 #151E2E → 面板 #182234 → 浮层 #1F2B3F，
// 明确区分窗口框架、写作区与浮层，文本 #E6EEF8 / 次级 #B8C5D6 / 弱化 #94A3B8 全量达 AA+。
const darkBase: Record<string, string> = {
  'bg-app': '#0F172A',
  'bg-shell': '#131C2E',
  'bg-panel': '#182234',
  'bg-document': '#151E2E',
  'bg-elevated': '#1F2B3F',
  'bg-tertiary': '#263449',
  'surface-raised': '#1F2B3F',
  'surface-subtle': '#182234',
  'surface-muted': '#263449',
  'text-primary': '#E6EEF8',
  'text-secondary': '#B8C5D6',
  'text-muted': '#94A3B8',
  'border': '#2C3B52',
  'border-strong': '#475A75',
  'brand-color': '#93C5FD',
  'accent-color': '#60A5FA',
  'accent-hover': '#93C5FD',
  'success-color': '#4ADE80',
  'warning-color': '#FBBF24',
  'danger-color': '#F87171',
  'info-color': '#60A5FA',
  'code-bg': '#1D283A',
  'code-text': '#E6EEF8',
  'code-title': '#93C5FD',
  'overlay-bg': 'rgba(2, 6, 23, .60)',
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

// 语法色板：与主题色板同谱系设计（明亮=700 级深色相，深色=300 级亮色相），
// 全部对画布背景（明亮 #FFFFFF / 深色 #111827 与 #1E293B）保持 ≥4.5:1 可读性，
// 注释色刻意压暗/压灰但仍可辨（任务书：注释可读）。
// Monaco 与 Markdown 预览共用这些值（经 code-* 派生），两处不再各自维护。
const LIGHT_SYNTAX: ThemeSyntax = {
  keyword: '#1D4ED8', string: '#15803D', comment: '#64748B', number: '#B45309',
  operator: '#475569', function: '#7C3AED', variable: '#BE123C', type: '#0F766E',
  tag: '#0E7490', attribute: '#A16207', regexp: '#9F1239',
};
const DARK_SYNTAX: ThemeSyntax = {
  keyword: '#93C5FD', string: '#86EFAC', comment: '#94A3B8', number: '#FCD34D',
  operator: '#CBD5E1', function: '#C4B5FD', variable: '#FCA5A5', type: '#5EEAD4',
  tag: '#67E8F9', attribute: '#F0ABFC', regexp: '#FDBA74',
};

/** rgba() 字符串：把 #rgb / #rrggbb 转成指定透明度的 rgba（派生 alpha token 用）。 */
function withAlpha(hex: string, alpha: number): string {
  const value = hex.trim();
  const shortMatch = /^#([0-9a-f]{3})$/i.exec(value);
  const normalized = shortMatch
    ? `#${shortMatch[1].split('').map((c) => c + c).join('')}`
    : value;
  const match = /^#([0-9a-f]{6})$/i.exec(normalized);
  if (!match) {
    console.warn(`[theme] withAlpha 收到非 hex 颜色，已回退安全透明色：${hex}`);
    return `rgba(128, 128, 128, ${alpha})`;
  }
  const int = parseInt(match[1], 16);
  const r = (int >> 16) & 255;
  const g = (int >> 8) & 255;
  const b = int & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * 派生管道（纯函数，可重放）：从基础色板 + 语法色 + Markdown 缺省，
 * 算出全部派生 token。apply.ts 合并 overrides 后重新调用它，实现
 * 「覆盖基础色 → 派生色联动重算」。
 *
 * 派生内容：
 *   text-color（=text-primary 别名）、chrome 背景（toolbar/menubar/tab/statusbar/tab-active）、
 *   alpha token（border-soft/hover/active/selected/accent-soft，随文字色与强调色联动）、
 *   code-*（自 syntax）、md-*（自 markdown 缺省或正文色）、
 *   accent-solid、on-*、*-text（自 colorTokens 无障碍函数）。
 */
export function deriveThemeVars(
  base: Record<string, string>,
  syntax: ThemeSyntax,
  mode: ThemeMode,
  markdown?: ThemeMarkdown,
): Record<string, string> {
  const dark = mode === 'dark';
  const derived: Record<string, string> = { ...base };

  // ── 别名与 chrome 背景：跟随画布/外壳，不单独维护 ──
  derived['text-color'] = base['text-primary'] ?? base['text-color'];
  derived['toolbar-bg'] = base['bg-shell'] ?? derived['toolbar-bg'];
  derived['menubar-bg'] = base['bg-shell'] ?? derived['menubar-bg'];
  derived['tab-bg'] = base['bg-shell'] ?? derived['tab-bg'];
  derived['statusbar-bg'] = base['bg-shell'] ?? derived['statusbar-bg'];
  derived['tab-active-bg'] = base['bg-document'] ?? derived['tab-active-bg'];

  // ── alpha token：随文字色/强调色联动（覆盖 text-primary/accent-color 会重算） ──
  const text = base['text-primary'] ?? '#000000';
  const accent = base['accent-color'] ?? '#2563EB';
  derived['border-soft'] = withAlpha(text, dark ? 0.08 : 0.06);
  derived['hover'] = withAlpha(text, dark ? 0.06 : 0.045);
  derived['active'] = withAlpha(text, dark ? 0.1 : 0.08);
  derived['selected'] = withAlpha(accent, dark ? 0.18 : 0.12);
  derived['accent-soft'] = withAlpha(accent, dark ? 0.16 : 0.1);

  // ── 预览代码块语法色：统一由 syntax 派生，Monaco 与 Markdown 共用 ──
  for (const [token, varKey] of Object.entries(SYNTAX_TO_CODE_VAR)) {
    derived[varKey] = syntax[token as keyof ThemeSyntax];
  }

  // ── Markdown 渲染层（--md-*）：缺省与既有 .preview-document 渲染一致 ──
  derived['md-h1'] = markdown?.h1 ?? derived['text-color'];
  derived['md-h2'] = markdown?.h2 ?? derived['text-color'];
  derived['md-h3'] = markdown?.h3 ?? derived['text-color'];
  derived['md-h4'] = markdown?.h4 ?? derived['text-color'];
  derived['md-h5'] = markdown?.h5 ?? derived['text-secondary'];
  derived['md-h6'] = markdown?.h6 ?? derived['text-color'];
  derived['md-link'] = markdown?.link ?? derived['accent-color'];
  derived['md-blockquote'] = markdown?.blockquote ?? derived['text-secondary'];

  // ── 无障碍派生：实心按钮前景、强调/状态文字对画布的可读色 ──
  const surface = base['bg-document'] ?? '#ffffff';
  derived['accent-solid'] = accessibleSolidColor(accent);
  derived['accent-solid-hover'] = accessibleSolidColor(base['accent-hover'] ?? accent);
  derived['on-accent'] = readableForeground(derived['accent-solid']);
  derived['on-success'] = readableForeground(base['success-color'] ?? '#16803C');
  derived['on-warning'] = readableForeground(base['warning-color'] ?? '#B66A16');
  derived['on-danger'] = readableForeground(base['danger-color'] ?? '#C24150');
  derived['accent-text'] = accessibleTextColor(accent, surface, mode);
  derived['secondary-text'] = accessibleTextColor(base['text-secondary'] ?? text, base['bg-panel'] ?? surface, mode);
  derived['muted-text'] = accessibleTextColor(base['text-muted'] ?? text, base['bg-panel'] ?? surface, mode);
  derived['success-text'] = accessibleTextColor(base['success-color'] ?? '#16803C', surface, mode);
  derived['warning-text'] = accessibleTextColor(base['warning-color'] ?? '#B66A16', surface, mode);
  derived['danger-text'] = accessibleTextColor(base['danger-color'] ?? '#C24150', surface, mode);

  return derived;
}

/** 派生 token 的键集合（apply.ts 重算时用于区分「基础键覆盖」与「派生键覆盖」）。 */
export function derivedTokenKeys(): Set<string> {
  const keys = new Set<string>([
    'text-color', 'toolbar-bg', 'menubar-bg', 'tab-bg', 'statusbar-bg', 'tab-active-bg',
    'border-soft', 'hover', 'active', 'selected', 'accent-soft',
    ...Object.values(SYNTAX_TO_CODE_VAR),
    'md-h1', 'md-h2', 'md-h3', 'md-h4', 'md-h5', 'md-h6', 'md-link', 'md-blockquote',
    'accent-solid', 'accent-solid-hover', 'on-accent', 'on-success', 'on-warning', 'on-danger',
    'accent-text', 'secondary-text', 'muted-text', 'success-text', 'warning-text', 'danger-text',
  ]);
  return keys;
}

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
  const base: Record<string, string> = { ...(mode === 'dark' ? darkBase : lightBase), ...vars };
  const merged = deriveThemeVars(base, syntax, mode, markdown);
  return {
    id,
    label,
    labelEn,
    mode,
    partner,
    baseVars: base,
    vars: merged,
    syntax,
    terminal,
    markdown,
  };
}

// 终端 ANSI 16 色 + 前后景：与新色板同谱系（明亮=700 级深色系，深色=300 级亮色系），
// 与语法色板协调。当前无终端组件消费（预留 token），改动须保持与状态色一致。
const lightTerminal = (over: Partial<ThemeTerminal>): ThemeTerminal => ({
  background: '#F8FAFC',
  foreground: '#1E293B',
  black: '#1E293B',
  red: '#C24150',
  green: '#16803C',
  yellow: '#B45309',
  blue: '#2563EB',
  magenta: '#7C3AED',
  cyan: '#0E7490',
  white: '#64748B',
  brightBlack: '#64748B',
  brightRed: '#B91C1C',
  brightGreen: '#15803D',
  brightYellow: '#92400E',
  brightBlue: '#1D4ED8',
  brightMagenta: '#6D28D9',
  brightCyan: '#155E75',
  brightWhite: '#1E293B',
  ...over,
});

const darkTerminal = (over: Partial<ThemeTerminal>): ThemeTerminal => ({
  background: '#111827',
  foreground: '#E5EDF7',
  black: '#4B5B73',
  red: '#F87171',
  green: '#4ADE80',
  yellow: '#FBBF24',
  blue: '#60A5FA',
  magenta: '#C4B5FD',
  cyan: '#67E8F9',
  white: '#B5C2D3',
  brightBlack: '#64748B',
  brightRed: '#FCA5A5',
  brightGreen: '#86EFAC',
  brightYellow: '#FDE68A',
  brightBlue: '#93C5FD',
  brightMagenta: '#DDD6FE',
  brightCyan: '#A5F3FC',
  brightWhite: '#F8FAFC',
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

/**
 * 合并用户 overrides 并重算派生 token（任务书阶段 2 的核心语义）：
 *   1. 覆盖落在基础键上的 → 进入派生管道重算（accent-solid 等联动）；
 *   2. 覆盖落在派生键上的（md-*、code-语法色等叶子 token）→ 重算后回写，不被冲掉；
 *   3. 未知键原样透传（向前兼容历史配置里的任意 token）。
 */
export function resolveEffectiveVars(
  theme: ThemeDefinition,
  overrides?: Record<string, string>,
): Record<string, string> {
  if (!overrides || Object.keys(overrides).length === 0) return theme.vars;
  const derivedKeys = derivedTokenKeys();
  const baseOverrides: Record<string, string> = {};
  const derivedOverrides: Record<string, string> = {};
  for (const [key, value] of Object.entries(overrides)) {
    if (derivedKeys.has(key)) derivedOverrides[key] = value;
    else baseOverrides[key] = value;
  }
  const base = { ...theme.baseVars, ...baseOverrides };
  const derived = deriveThemeVars(base, theme.syntax, theme.mode, theme.markdown);
  return { ...base, ...derived, ...derivedOverrides };
}
