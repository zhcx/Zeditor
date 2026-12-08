import type { ThemeSettingDefinition } from './schema.ts';
import { getThemeById } from './index.ts';

// 主题级可调 token 声明（声明式设置 schema）。
//
// 任务书阶段 4：设置 → 外观 → 主题 提供五组完整控制区
//   基础（表面/画布）、文字、交互（强调/边框）、状态（成功/警告/危险/信息）、
//   编辑器（代码块 + Markdown 渲染层 + 语法高亮 11 类）。
//
// 覆盖语义（resolveEffectiveVars，见 index.ts）：
//   - 覆盖基础键（bg-*/text-primary/accent-color/…）→ 派生 token 联动重算
//     （accent-solid/on-accent/hover/selected/chrome 背景等）；
//   - 覆盖派生键（md-*/code-语法色）→ 重算后回写，原样生效；
//   - text-color 不单独暴露：它是 text-primary 的派生别名，改 text-primary 即联动。
//
// 键约定：tokens 用 --xxx（对齐 schema.ts 的 CSS_VAR_PATTERN），覆盖键用 xxx
// （去掉前导 --，对齐 settings.json 的 theme_overrides 存储约定）。

const color = (id: string, label: string): ThemeSettingDefinition => ({ id, control: 'color', label, tokens: [`--${id}`] });

export interface ThemeTokenGroup {
  id: string;
  label: string;
  /** 组说明（设置面板渲染为小字）。 */
  description: string;
  settings: ThemeSettingDefinition[];
}

export const THEME_TOKEN_GROUPS: ThemeTokenGroup[] = [
  {
    id: 'base',
    label: '基础',
    description: '应用外壳、面板与画布表面',
    settings: [
      color('bg-app', '应用背景'),
      color('bg-shell', '外壳背景'),
      color('bg-panel', '面板背景'),
      color('bg-document', '文档画布'),
      color('bg-elevated', '浮层背景'),
      color('bg-tertiary', '三级背景'),
      color('surface-raised', '凸起表面'),
      color('surface-subtle', '弱表面'),
      color('surface-muted', '暗表面'),
    ],
  },
  {
    id: 'text',
    label: '文字',
    description: '正文、次级与弱化文字（联动派生别名与悬停层）',
    settings: [
      color('text-primary', '主要文字'),
      color('text-secondary', '次级文字'),
      color('text-muted', '弱化文字'),
    ],
  },
  {
    id: 'interactive',
    label: '交互',
    description: '强调色、品牌色与边框（联动实心按钮与选中态）',
    settings: [
      color('accent-color', '强调色'),
      color('accent-hover', '强调悬停'),
      color('brand-color', '品牌色'),
      color('border', '边框'),
      color('border-strong', '强边框'),
    ],
  },
  {
    id: 'state',
    label: '状态',
    description: '成功、警告、危险与信息色',
    settings: [
      color('success-color', '成功'),
      color('warning-color', '警告'),
      color('danger-color', '危险'),
      color('info-color', '信息'),
    ],
  },
  {
    id: 'editor',
    label: '编辑器',
    description: '代码块、Markdown 渲染层与语法高亮（编辑器与预览共用）',
    settings: [
      color('code-bg', '代码块背景'),
      color('code-text', '代码块文字'),
      color('code-title', '代码块标题'),
      color('md-h1', '标题 H1'),
      color('md-h2', '标题 H2'),
      color('md-h3', '标题 H3'),
      color('md-h4', '标题 H4'),
      color('md-h5', '标题 H5'),
      color('md-h6', '标题 H6'),
      color('md-link', '链接颜色'),
      color('md-blockquote', '引用颜色'),
      color('code-keyword', '语法·关键字'),
      color('code-string', '语法·字符串'),
      color('code-comment', '语法·注释'),
      color('code-number', '语法·数字'),
      color('code-operator', '语法·运算符'),
      color('code-function', '语法·函数'),
      color('code-variable', '语法·变量'),
      color('code-type', '语法·类型'),
      color('code-tag', '语法·标签'),
      color('code-attribute', '语法·属性'),
      color('code-regexp', '语法·正则'),
    ],
  },
];

/** 全部可调 token（扁平列表，兼容旧引用与测试）。 */
export const THEME_TOKEN_SETTINGS: ThemeSettingDefinition[] = THEME_TOKEN_GROUPS.flatMap((group) => group.settings);

// 覆盖键：取 tokens[0] 去掉前导 --。与 theme_overrides 的存储键一致。
export function overrideKeyFor(setting: ThemeSettingDefinition): string {
  const token = setting.tokens?.[0] ?? `--${setting.id}`;
  return token.startsWith('--') ? token.slice(2) : token;
}

// 读取某主题某 token 的当前生效值：用户覆盖优先，否则主题有效 token（含派生重算）。
// 返回 undefined 表示该主题没有此 token。
export function resolveThemeTokenValue(
  themeId: string,
  setting: ThemeSettingDefinition,
  overrides?: Record<string, Record<string, string>>,
  effectiveVars?: Record<string, string>,
): string | undefined {
  const key = overrideKeyFor(setting);
  const override = overrides?.[themeId]?.[key];
  if (override !== undefined && override !== '') return override;
  if (effectiveVars && effectiveVars[key] !== undefined) return effectiveVars[key];
  return getThemeById(themeId)?.vars[key];
}

// 该主题当前是否存在用户覆盖（用于"恢复默认"按钮的可用态）。
export function hasThemeOverrides(
  themeId: string,
  overrides?: Record<string, Record<string, string>>,
): boolean {
  const entry = overrides?.[themeId];
  return Boolean(entry && Object.keys(entry).length > 0);
}
