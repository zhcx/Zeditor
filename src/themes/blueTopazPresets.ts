/**
 * Blue Topaz 六套配色预设（阶段 2 暂缓项，现补全）。
 *
 * 参考 Morz Blue Topaz 的六套配色（默认·蓝宝 / Simplicity 极简 / Avocado 牛油果 /
 * Honey milk 蜂蜜牛奶 / Hazelnut chocolate 榛子巧克力 / Autumn 秋），每套含明暗两版。
 * 预设以「token 覆盖集」形式表达，可叠加到 blue-topaz / blue-topaz-dark 基础主题之上
 * （复用阶段 2 的 theme_overrides 机制）。
 *
 * 设计原则：只覆盖强调色族（accent/brand）与背景色调（bg-*），保留排版/语法/状态色，
 * 使六套预设共享同一套结构与可读性基线。所有前景色对背景保持 ≥4.5:1（由基础主题派生
 * 机制与人工选色保证；测试校验 hex 合法性）。
 */

export interface BlueTopazPreset {
  /** 预设 id（稳定，用于持久化）。 */
  id: string;
  label: string;
  labelEn: string;
  /** 一句风格说明。 */
  description: string;
  /** 浅色模式 token 覆盖（键不带 -- 前缀，与 ThemeDefinition.vars 一致）。 */
  light: Record<string, string>;
  /** 深色模式 token 覆盖。 */
  dark: Record<string, string>;
}

/** 每套预设覆盖的 token 键（强调色族 + 背景色调）。 */
const PRESET_TOKEN_KEYS = [
  'accent-color',
  'accent-hover',
  'brand-color',
  'accent-soft',
  'bg-app',
  'bg-shell',
  'bg-document',
] as const;

export const BLUE_TOPAZ_PRESETS: BlueTopazPreset[] = [
  {
    id: 'topaz',
    label: '默认·蓝宝',
    labelEn: 'Default Topaz',
    description: '托帕蓝强调色，蓝系标题梯度，蓝晶主题的基准配色。',
    light: {
      'accent-color': '#2f7fd1',
      'accent-hover': '#1e5fa8',
      'brand-color': '#1e5fa8',
      'accent-soft': 'rgba(47, 127, 209, .12)',
      'bg-app': '#f5f7fb',
      'bg-shell': '#eaeef6',
      'bg-document': '#ffffff',
    },
    dark: {
      'accent-color': '#4f9ae8',
      'accent-hover': '#6db3f2',
      'brand-color': '#6db3f2',
      'accent-soft': 'rgba(79, 154, 232, .16)',
      'bg-app': '#141a24',
      'bg-shell': '#1a2230',
      'bg-document': '#1e2735',
    },
  },
  {
    id: 'simplicity',
    label: '极简',
    labelEn: 'Simplicity',
    description: '低饱和灰蓝，克制的极简配色，降低视觉噪声。',
    light: {
      'accent-color': '#5b7a99',
      'accent-hover': '#46617d',
      'brand-color': '#3d5a73',
      'accent-soft': 'rgba(91, 122, 153, .12)',
      'bg-app': '#f6f7f9',
      'bg-shell': '#eceef1',
      'bg-document': '#ffffff',
    },
    dark: {
      'accent-color': '#8aa8c7',
      'accent-hover': '#a8c0d8',
      'brand-color': '#8aa8c7',
      'accent-soft': 'rgba(138, 168, 199, .16)',
      'bg-app': '#16191e',
      'bg-shell': '#1c2027',
      'bg-document': '#20242c',
    },
  },
  {
    id: 'avocado',
    label: '牛油果',
    labelEn: 'Avocado',
    description: '清新绿色强调，柔和的浅绿背景色调。',
    light: {
      'accent-color': '#6a994e',
      'accent-hover': '#58823d',
      'brand-color': '#386641',
      'accent-soft': 'rgba(106, 153, 78, .12)',
      'bg-app': '#f6f8f3',
      'bg-shell': '#edf1e8',
      'bg-document': '#ffffff',
    },
    dark: {
      'accent-color': '#8fbf6f',
      'accent-hover': '#a8cf8b',
      'brand-color': '#8fbf6f',
      'accent-soft': 'rgba(143, 191, 111, .16)',
      'bg-app': '#161c14',
      'bg-shell': '#1c241a',
      'bg-document': '#202a1e',
    },
  },
  {
    id: 'honey',
    label: '蜂蜜牛奶',
    labelEn: 'Honey Milk',
    description: '温暖蜂蜜金强调，奶油色背景，柔和护眼。',
    light: {
      'accent-color': '#c9a227',
      'accent-hover': '#a8861f',
      'brand-color': '#8a6d1f',
      'accent-soft': 'rgba(201, 162, 39, .14)',
      'bg-app': '#fbf8f0',
      'bg-shell': '#f3eddf',
      'bg-document': '#fffdf7',
    },
    dark: {
      'accent-color': '#e0c05a',
      'accent-hover': '#edd278',
      'brand-color': '#e0c05a',
      'accent-soft': 'rgba(224, 192, 90, .16)',
      'bg-app': '#1c1a14',
      'bg-shell': '#24211a',
      'bg-document': '#2a261e',
    },
  },
  {
    id: 'hazelnut',
    label: '榛子巧克力',
    labelEn: 'Hazelnut Chocolate',
    description: '温暖棕褐强调，巧克力色背景，沉稳质感。',
    light: {
      'accent-color': '#8b5e3c',
      'accent-hover': '#6f4a2f',
      'brand-color': '#5c3a21',
      'accent-soft': 'rgba(139, 94, 60, .13)',
      'bg-app': '#f8f4f0',
      'bg-shell': '#efe7df',
      'bg-document': '#fffbf7',
    },
    dark: {
      'accent-color': '#c49a6c',
      'accent-hover': '#d8b48c',
      'brand-color': '#c49a6c',
      'accent-soft': 'rgba(196, 154, 108, .16)',
      'bg-app': '#1c1714',
      'bg-shell': '#241d18',
      'bg-document': '#2a221c',
    },
  },
  {
    id: 'autumn',
    label: '秋',
    labelEn: 'Autumn',
    description: '铁锈橙强调，暖秋背景色调，温暖而醒目。',
    light: {
      'accent-color': '#c1440e',
      'accent-hover': '#9e370b',
      'brand-color': '#8a3c1e',
      'accent-soft': 'rgba(193, 68, 14, .12)',
      'bg-app': '#faf5f0',
      'bg-shell': '#f2e9df',
      'bg-document': '#fffaf5',
    },
    dark: {
      'accent-color': '#e8743c',
      'accent-hover': '#f08c5a',
      'brand-color': '#e8743c',
      'accent-soft': 'rgba(232, 116, 60, .16)',
      'bg-app': '#1c1613',
      'bg-shell': '#241c17',
      'bg-document': '#2a201a',
    },
  },
];

const PRESET_MAP = new Map(BLUE_TOPAZ_PRESETS.map((preset) => [preset.id, preset]));

export function getBlueTopazPresetById(id: string): BlueTopazPreset | undefined {
  return PRESET_MAP.get(id);
}

/**
 * 取某预设在指定明暗模式下的 token 覆盖集。
 * 返回的键可直接合并进 theme_overrides['blue-topaz'] / ['blue-topaz-dark']。
 */
export function blueTopazPresetOverrides(presetId: string, mode: 'light' | 'dark'): Record<string, string> | null {
  const preset = PRESET_MAP.get(presetId);
  if (!preset) return null;
  return { ...(mode === 'dark' ? preset.dark : preset.light) };
}

/**
 * 把预设覆盖集展开为 theme_overrides 形状：{ 'blue-topaz': {...}, 'blue-topaz-dark': {...} }。
 * 供设置面板「应用预设」一次性写入两个模式的覆盖。
 */
export function blueTopazPresetThemeOverrides(presetId: string): Record<string, Record<string, string>> | null {
  const preset = PRESET_MAP.get(presetId);
  if (!preset) return null;
  return {
    'blue-topaz': { ...preset.light },
    'blue-topaz-dark': { ...preset.dark },
  };
}

export { PRESET_TOKEN_KEYS };
