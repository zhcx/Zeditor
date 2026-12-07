import type { ThemeSettingDefinition } from './schema.ts';
import { getThemeById } from './index.ts';

// 主题级可调 token 声明（声明式设置 schema）。
//
// 只暴露叶子 token：这些值被 CSS 直接使用，且不触发派生 token 级联
// （accent-solid / on-accent 等由 defineTheme 从基础色板算出），因此单独覆盖
// 它们不会造成派生色失配。字体大小/行距/内容宽度等排版项已由外观设置
// （appearanceSettings）独立管理，不在主题覆盖里重复。
//
// 键约定：tokens 用 --xxx（对齐 schema.ts 的 CSS_VAR_PATTERN），覆盖键用 xxx
// （去掉前导 --，对齐 settings.json 的 theme_overrides 存储约定）。
export const THEME_TOKEN_SETTINGS: ThemeSettingDefinition[] = [
  { id: 'md-h1', control: 'color', label: '标题 H1', tokens: ['--md-h1'] },
  { id: 'md-h2', control: 'color', label: '标题 H2', tokens: ['--md-h2'] },
  { id: 'md-h3', control: 'color', label: '标题 H3', tokens: ['--md-h3'] },
  { id: 'md-h4', control: 'color', label: '标题 H4', tokens: ['--md-h4'] },
  { id: 'md-h5', control: 'color', label: '标题 H5', tokens: ['--md-h5'] },
  { id: 'md-h6', control: 'color', label: '标题 H6', tokens: ['--md-h6'] },
  { id: 'md-link', control: 'color', label: '链接颜色', tokens: ['--md-link'] },
  { id: 'md-blockquote', control: 'color', label: '引用颜色', tokens: ['--md-blockquote'] },
  { id: 'code-bg', control: 'color', label: '代码块背景', tokens: ['--code-bg'] },
  { id: 'code-text', control: 'color', label: '代码块文字', tokens: ['--code-text'] },
];

// 覆盖键：取 tokens[0] 去掉前导 --。与 theme_overrides 的存储键一致。
export function overrideKeyFor(setting: ThemeSettingDefinition): string {
  const token = setting.tokens?.[0] ?? `--${setting.id}`;
  return token.startsWith('--') ? token.slice(2) : token;
}

// 读取某主题某 token 的当前生效值：用户覆盖优先，否则主题内置默认。
// 返回 undefined 表示该主题没有此 token（理论上不会发生——defineTheme 为所有
// 主题派生 --md-*，lightBase/darkBase 提供 --code-*）。
export function resolveThemeTokenValue(
  themeId: string,
  setting: ThemeSettingDefinition,
  overrides?: Record<string, Record<string, string>>
): string | undefined {
  const key = overrideKeyFor(setting);
  const override = overrides?.[themeId]?.[key];
  if (override !== undefined && override !== '') return override;
  return getThemeById(themeId)?.vars[key];
}

// 该主题当前是否存在用户覆盖（用于"恢复默认"按钮的可用态）。
export function hasThemeOverrides(
  themeId: string,
  overrides?: Record<string, Record<string, string>>
): boolean {
  const entry = overrides?.[themeId];
  return Boolean(entry && Object.keys(entry).length > 0);
}