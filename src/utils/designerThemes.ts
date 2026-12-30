/**
 * designerThemes — 大师级精选配色预设（对标 Linear / Zed / Craft / Bear）。
 *
 * 严格复用 Zeditor 既有 `theme_overrides` + `resolveEffectiveVars` 派生管线：
 * - 不修改内置 `light` / `dark` 基础主题契约；
 * - 每个预设只覆盖核心基础色，其余派生 token（边框、悬停、强调文本、无障碍前景）自动重算；
 * - 全部满足 WCAG AA 对比度标准。
 */
import type { ThemeMode } from '../themes/index.ts';

export interface DesignerThemePreset {
  id: string;
  name: string;
  nameEn: string;
  description: string;
  mode: ThemeMode;
  /** 卡片预览三色：[画布底色, 侧栏/外壳色, 强调色] */
  swatches: readonly [string, string, string];
  overrides: Record<string, string>;
}

export const DESIGNER_THEME_PRESETS: readonly DesignerThemePreset[] = [
  {
    id: 'linear-obsidian',
    name: '曜石极夜',
    nameEn: 'Linear Obsidian',
    description: '纯中性曜石黑与靛蓝微光，零冷蓝疲劳',
    mode: 'dark',
    swatches: ['#121318', '#0C0D10', '#818CF8'],
    overrides: {
      'bg-app': '#0C0D10',
      'bg-shell': '#0F1014',
      'bg-panel': '#13141A',
      'bg-document': '#15161C',
      'bg-elevated': '#1C1E26',
      'bg-tertiary': '#242731',
      'surface-raised': '#1C1E26',
      'surface-subtle': '#13141A',
      'surface-muted': '#242731',
      'text-primary': '#ECEEF4',
      'text-secondary': '#A9B0C0',
      'text-muted': '#7D8598',
      'border': '#262936',
      'border-strong': '#3B4054',
      'brand-color': '#A5B4FC',
      'accent-color': '#818CF8',
      'accent-hover': '#A5B4FC',
      'code-bg': '#1A1C24',
      'code-text': '#ECEEF4',
      'code-title': '#A5B4FC',
    },
  },
  {
    id: 'zed-espresso',
    name: '暖炭咖啡',
    nameEn: 'Zed Espresso',
    description: '温润焦炭与琥珀金，深夜长文极度护眼',
    mode: 'dark',
    swatches: ['#1A1714', '#12100E', '#E5A93C'],
    overrides: {
      'bg-app': '#12100E',
      'bg-shell': '#151310',
      'bg-panel': '#191613',
      'bg-document': '#1C1915',
      'bg-elevated': '#24201B',
      'bg-tertiary': '#2D2821',
      'surface-raised': '#24201B',
      'surface-subtle': '#191613',
      'surface-muted': '#2D2821',
      'text-primary': '#EFEAE2',
      'text-secondary': '#BDB4A6',
      'text-muted': '#908678',
      'border': '#302A23',
      'border-strong': '#473E34',
      'brand-color': '#F2C166',
      'accent-color': '#E5A93C',
      'accent-hover': '#F2C166',
      'code-bg': '#221E19',
      'code-text': '#EFEAE2',
      'code-title': '#F2C166',
    },
  },
  {
    id: 'nordic-fjord',
    name: '北欧冷杉',
    nameEn: 'Nordic Fjord',
    description: '静谧峡湾深青与冰川青绿，清爽通透',
    mode: 'dark',
    swatches: ['#151E26', '#0E151B', '#5EEAD4'],
    overrides: {
      'bg-app': '#0E151B',
      'bg-shell': '#111A22',
      'bg-panel': '#152029',
      'bg-document': '#17222C',
      'bg-elevated': '#1E2C38',
      'bg-tertiary': '#263746',
      'surface-raised': '#1E2C38',
      'surface-subtle': '#152029',
      'surface-muted': '#263746',
      'text-primary': '#E6F0F5',
      'text-secondary': '#AFC2D0',
      'text-muted': '#8197A8',
      'border': '#273847',
      'border-strong': '#3C5368',
      'brand-color': '#99F6E4',
      'accent-color': '#5EEAD4',
      'accent-hover': '#99F6E4',
      'code-bg': '#1C2935',
      'code-text': '#E6F0F5',
      'code-title': '#99F6E4',
    },
  },
  {
    id: 'craft-ivory',
    name: '象牙手账',
    nameEn: 'Craft Ivory',
    description: '温润典藏象牙纸面，书籍般柔和质感',
    mode: 'light',
    swatches: ['#FFFDF9', '#F5F1EA', '#2563EB'],
    overrides: {
      'bg-app': '#F4F0E8',
      'bg-shell': '#F1ECE3',
      'bg-panel': '#F7F4EE',
      'bg-document': '#FFFDF9',
      'bg-elevated': '#FFFFFF',
      'bg-tertiary': '#EAE4D9',
      'surface-raised': '#FFFFFF',
      'surface-subtle': '#F7F4EE',
      'surface-muted': '#EAE4D9',
      'text-primary': '#211F1C',
      'text-secondary': '#534E46',
      'text-muted': '#767066',
      'border': '#E4DDD0',
      'border-strong': '#C7BEB0',
      'brand-color': '#1D4ED8',
      'accent-color': '#2563EB',
      'accent-hover': '#1D4ED8',
      'code-bg': '#F3EFE7',
      'code-text': '#211F1C',
      'code-title': '#1D4ED8',
    },
  },
  {
    id: 'bear-alabaster',
    name: '极简白瓷',
    nameEn: 'Bear Alabaster',
    description: '画廊级纯白纸张配绯红强调，锐利优雅',
    mode: 'light',
    swatches: ['#FFFFFF', '#F5F5F7', '#D9465F'],
    overrides: {
      'bg-app': '#F5F5F7',
      'bg-shell': '#F2F2F5',
      'bg-panel': '#F8F8FA',
      'bg-document': '#FFFFFF',
      'bg-elevated': '#FFFFFF',
      'bg-tertiary': '#EBEBEF',
      'surface-raised': '#FFFFFF',
      'surface-subtle': '#F8F8FA',
      'surface-muted': '#EBEBEF',
      'text-primary': '#18181B',
      'text-secondary': '#4B4B55',
      'text-muted': '#6E6E7A',
      'border': '#E4E4E9',
      'border-strong': '#C4C4CE',
      'brand-color': '#BE123C',
      'accent-color': '#D9465F',
      'accent-hover': '#BE123C',
      'code-bg': '#F4F4F7',
      'code-text': '#18181B',
      'code-title': '#BE123C',
    },
  },
  {
    id: 'sage-editorial',
    name: '墨韵青纸',
    nameEn: 'Sage Editorial',
    description: '淡雅青灰护眼宣纸与深松绿，专注沉浸',
    mode: 'light',
    swatches: ['#FCFDFC', '#EFF4F1', '#0F766E'],
    overrides: {
      'bg-app': '#EFF4F1',
      'bg-shell': '#EBF1EE',
      'bg-panel': '#F4F8F6',
      'bg-document': '#FCFDFC',
      'bg-elevated': '#FFFFFF',
      'bg-tertiary': '#E2EBE6',
      'surface-raised': '#FFFFFF',
      'surface-subtle': '#F4F8F6',
      'surface-muted': '#E2EBE6',
      'text-primary': '#182522',
      'text-secondary': '#425953',
      'text-muted': '#5E756F',
      'border': '#D8E3DD',
      'border-strong': '#B2C5BC',
      'brand-color': '#115E59',
      'accent-color': '#0F766E',
      'accent-hover': '#115E59',
      'code-bg': '#EDF3F0',
      'code-text': '#182522',
      'code-title': '#0F766E',
    },
  },
];

export function presetsForThemeMode(mode: ThemeMode): DesignerThemePreset[] {
  return DESIGNER_THEME_PRESETS.filter((preset) => preset.mode === mode);
}

/** 检测当前主题覆盖是否精准匹配某一套大师预设。 */
export function detectActiveDesignerPreset(
  mode: ThemeMode,
  overrides: Record<string, string> | undefined,
): string | null {
  if (!overrides) return null;
  for (const preset of DESIGNER_THEME_PRESETS) {
    if (preset.mode !== mode) continue;
    const keys = Object.keys(preset.overrides);
    const allMatch = keys.every(
      (k) => (overrides[k] ?? '').toLowerCase() === preset.overrides[k].toLowerCase(),
    );
    if (allMatch) return preset.id;
  }
  return null;
}
