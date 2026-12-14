// 主题 manifest 与设置 schema：类型定义 + 校验规则 + 安全断言。
//
// 设计镜像 src/utils/pluginManifest.ts 的安全哲学：
//   - 主题只承载声明式数据，拒绝 code/script/entrypoint/module/url 等可执行键；
//   - 防御式解析，非法输入立即抛出中文错误，不静默吞掉；
//   - CSS 断言禁止脚本执行与远程资源加载（expression/javascript:/@import/外部 url）。
//
// 阶段 1 用途：定义主题文件格式契约（themes/builtin/* 的 manifest.json + *.css），
// loader.ts 复用本文件的解析与断言；themeLoader.test.ts 以 fs 读取真实主题文件校验。
// 阶段 2 的自定义主题加载（Rust scan）与主题设置 UI 将直接复用这些规则。

export type ThemeMode = 'light' | 'dark';

/** 主题目录内 manifest.json 的结构（字段与参考实现的 THEME-DEVELOPMENT 对齐并加严）。 */
export interface ThemeManifest {
  /** 稳定主题 id：用户偏好与设置的锚点，改名会失联，发布后不可变。 */
  id: string;
  /** 展示名。 */
  name: string;
  /** 语义化版本 x.y.z。 */
  version: string;
  /** 作者。 */
  author: string;
  /** 简介。 */
  description: string;
  /** 该主题覆盖的明暗模式，至少一个。 */
  modes: ThemeMode[];
  /** 明暗配对主题 id（可选）：状态栏一键切换时使用。 */
  partner?: string;
  /** 派生自哪个内置主题 id（可选）：用于"已修改/恢复默认"。 */
  base?: string;
  /** 预览图文件名（可选）。 */
  preview?: string;
  /** 兼容性说明（可选）。 */
  compatibility?: string;
  /** 浅色 CSS 文件名（可选，默认 light.css）。 */
  light?: string;
  /** 深色 CSS 文件名（可选，默认 dark.css）。 */
  dark?: string;
  /** 导出 CSS 文件名（可选，默认 export.css）。 */
  export?: string;
}

/** 主题 id 规则：与插件 id 一致，小写字母/数字开头，允许点/下划线/连字符，最长 81 字符。 */
const THEME_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,80}$/;
/** 语义化版本：x.y.z，允许预发布/构建后缀。 */
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+].*)?$/;
/** CSS 变量名规则：-- 前缀 + 小写字母/数字/连字符。 */
const CSS_VAR_PATTERN = /^--[a-z0-9-]+$/;

/** 单个主题文本文件（manifest/css/export）大小上限：与 Typora 主题校验的 2 MiB 对齐。 */
export const MAX_THEME_FILE_BYTES = 2 * 1024 * 1024;
/** 单个内联资源（data: 图片/字体）大小上限：对齐参考实现的 12 MB。 */
export const MAX_THEME_RESOURCE_BYTES = 12 * 1024 * 1024;

/** manifest 中绝不出现的键：声明式主题不得携带代码或远程入口。 */
const FORBIDDEN_MANIFEST_KEYS = ['code', 'script', 'entrypoint', 'module', 'url'];

/** 主题目录内约定的默认文件名（manifest 未显式指定时使用）。 */
export const LIGHT_CSS_FILE = 'light.css';
export const DARK_CSS_FILE = 'dark.css';
export const EXPORT_CSS_FILE = 'export.css';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRequiredString(record: Record<string, unknown>, key: string, maxLength: number): string {
  const value = record[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`主题 manifest 缺少或非法字段 ${key}`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new Error(`主题 manifest 字段 ${key} 超过 ${maxLength} 字符`);
  }
  return trimmed;
}

function readOptionalString(record: Record<string, unknown>, key: string, maxLength: number): string | undefined {
  const raw = record[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(`主题 manifest 字段 ${key} 格式无效`);
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    throw new Error(`主题 manifest 字段 ${key} 超过 ${maxLength} 字符`);
  }
  return trimmed;
}

/** 读取主题目录内的相对文件名：拒绝路径穿越与绝对路径。 */
function readRelativeFileName(record: Record<string, unknown>, key: string): string | undefined {
  const raw = record[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(`主题 manifest 字段 ${key} 格式无效`);
  }
  const value = raw.trim();
  if (value.includes('..') || value.startsWith('/') || value.startsWith('\\') || /^[a-zA-Z]:/.test(value)) {
    throw new Error(`主题 manifest 字段 ${key} 必须是主题目录内的相对文件名`);
  }
  return value;
}

function readModes(raw: unknown): ThemeMode[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('主题 manifest 缺少 modes 或 modes 为空');
  }
  const modes: ThemeMode[] = [];
  for (const mode of raw) {
    if (mode !== 'light' && mode !== 'dark') {
      throw new Error(`主题 modes 含非法值：${String(mode)}（仅允许 light/dark）`);
    }
    if (!modes.includes(mode)) modes.push(mode);
  }
  return modes;
}

/**
 * 解析并校验主题 manifest。任何字段非法都抛出中文错误，调用方（loader）据此回退默认主题。
 * 拒绝 FORBIDDEN_MANIFEST_KEYS 中的可执行键——主题不是代码载体。
 */
export function parseThemeManifest(source: string): ThemeManifest {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error('主题 manifest 不是有效 JSON');
  }
  if (!isRecord(value)) throw new Error('主题 manifest 格式无效');
  for (const key of FORBIDDEN_MANIFEST_KEYS) {
    if (key in value) {
      throw new Error(`主题 manifest 不允许字段 ${key}（声明式主题不含代码或远程入口）`);
    }
  }

  const id = readRequiredString(value, 'id', 81);
  if (!THEME_ID_PATTERN.test(id)) {
    throw new Error('主题 id 必须以小写字母或数字开头，仅含小写字母/数字/点/下划线/连字符，最长 81 字符');
  }
  const version = readRequiredString(value, 'version', 32);
  if (!VERSION_PATTERN.test(version)) {
    throw new Error(`主题版本号无效：${version}（要求 x.y.z 语义化版本）`);
  }
  const modes = readModes(value.modes);

  const manifest: ThemeManifest = {
    id,
    name: readRequiredString(value, 'name', 80),
    version,
    author: readRequiredString(value, 'author', 80),
    description: readRequiredString(value, 'description', 500),
    modes,
  };

  const partner = readOptionalString(value, 'partner', 81);
  if (partner !== undefined) {
    if (!THEME_ID_PATTERN.test(partner)) throw new Error(`主题 partner 不是合法主题 id：${partner}`);
    manifest.partner = partner;
  }
  const base = readOptionalString(value, 'base', 81);
  if (base !== undefined) {
    if (!THEME_ID_PATTERN.test(base)) throw new Error(`主题 base 不是合法主题 id：${base}`);
    manifest.base = base;
  }
  const preview = readOptionalString(value, 'preview', 200);
  if (preview !== undefined) manifest.preview = preview;
  const compatibility = readOptionalString(value, 'compatibility', 100);
  if (compatibility !== undefined) manifest.compatibility = compatibility;

  const light = readRelativeFileName(value, 'light');
  if (light !== undefined) manifest.light = light;
  const dark = readRelativeFileName(value, 'dark');
  if (dark !== undefined) manifest.dark = dark;
  const exportCss = readRelativeFileName(value, 'export');
  if (exportCss !== undefined) manifest.export = exportCss;

  return manifest;
}

/** 断言主题文本文件大小合法（字节数由调用方从文件系统或 buffer 取得）。 */
export function assertThemeByteSize(bytes: number, label: string): void {
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new Error(`主题文件 ${label} 大小无效`);
  }
  if (bytes > MAX_THEME_FILE_BYTES) {
    throw new Error(`主题文件 ${label} 超过 ${MAX_THEME_FILE_BYTES} 字节上限`);
  }
}

// ---------------------------------------------------------------------------
// CSS 安全断言：声明式主题禁止脚本执行与远程资源加载。
//   - @import：可能拉取远程样式表，阶段 1 不支持主题组合，禁止；
//   - expression()/javascript:/vbscript:：旧脚本执行入口，禁止；
//   - url()：仅允许 data: 内联图片/字体（CSS 图片上下文中 SVG 不执行脚本），
//            其余外部引用（含相对路径）一律拒绝，避免路径穿越与远程加载。
// ---------------------------------------------------------------------------

const FORBIDDEN_CSS_PATTERNS: Array<[RegExp, string]> = [
  [/@import\b/i, '@import'],
  [/expression\s*\(/i, 'expression()'],
  [/javascript\s*:/i, 'javascript:'],
  [/vbscript\s*:/i, 'vbscript:'],
];

/** data: 内联资源白名单：图片（含 svg+xml，CSS 图片上下文安全）与字体。 */
const DATA_URL_PATTERN =
  /^data:(?:image\/(?:png|jpeg|gif|webp|svg\+xml)|font\/(?:woff2?|ttf|otf|eot))(?:[;,]|$)/i;

const CSS_URL_PATTERN = /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi;

/**
 * 校验主题 CSS 安全性。任何脚本入口、远程或非白名单资源引用都抛出中文错误。
 * 通过校验的 CSS 才能被注入 <html> 行内变量或 <style> 标签。
 */
export function assertThemeCssSafe(css: string): void {
  for (const [pattern, label] of FORBIDDEN_CSS_PATTERNS) {
    if (pattern.test(css)) {
      throw new Error(`主题 CSS 不允许 ${label}（声明式主题禁止脚本与远程资源）`);
    }
  }
  CSS_URL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CSS_URL_PATTERN.exec(css)) !== null) {
    const target = match[2].trim();
    if (target === '' || target.startsWith('#')) continue; // 空 url 或片段锚点，非资源引用
    if (target.startsWith('data:')) {
      if (!DATA_URL_PATTERN.test(target)) {
        throw new Error('主题 CSS 的 data: url 仅允许图片（png/jpeg/gif/webp/svg+xml）或字体类型');
      }
      if (target.length > MAX_THEME_RESOURCE_BYTES) {
        throw new Error('主题 CSS 内联资源超过 12 MB 上限');
      }
      continue;
    }
    throw new Error(`主题 CSS 引用外部资源被拒绝：${target.slice(0, 120)}`);
  }
}

// ---------------------------------------------------------------------------
// 主题设置 schema（Style Settings 等价物）：阶段 1 定义格式与解析，阶段 2 接设置 UI。
// 与参考实现的 Style Settings 的 8 种类型对齐，归并为 7 种控件：
//   heading（分组标题）/ color（颜色）/ number（数值）/ slider（滑块）/
//   text（文本）/ toggle（开关，绑定 body class）/ select（下拉）。
// 变量型设置绑定 CSS 变量名（tokens），控件型设置绑定 body class 名（className）。
// ---------------------------------------------------------------------------

export type ThemeSettingControl = 'heading' | 'color' | 'number' | 'slider' | 'text' | 'toggle' | 'select';

const SETTING_CONTROLS: readonly ThemeSettingControl[] = [
  'heading',
  'color',
  'number',
  'slider',
  'text',
  'toggle',
  'select',
];

export interface ThemeSettingOption {
  label: string;
  value: string;
}

export interface ThemeSettingDefinition {
  id: string;
  control: ThemeSettingControl;
  label: string;
  /** 变量型设置绑定的 CSS 变量名（含 -- 前缀）。 */
  tokens?: string[];
  /** 控件型设置绑定的 body class 名（toggle/select 使用）。 */
  className?: string;
  default?: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: ThemeSettingOption[];
}

export interface ThemeSettingsSchema {
  title: string;
  settings: ThemeSettingDefinition[];
}

/**
 * 解析并校验主题设置 schema（JSON）。供阶段 2 主题设置面板与 Blue Topaz 预设使用。
 * 设置项 id 唯一、control 在白名单内、tokens 必须是合法 CSS 变量名。
 */
export function parseThemeSettingsSchema(source: string): ThemeSettingsSchema {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error('主题设置 schema 不是有效 JSON');
  }
  if (!isRecord(value) || !Array.isArray(value.settings)) {
    throw new Error('主题设置 schema 格式无效');
  }
  const settings: ThemeSettingDefinition[] = [];
  const seen = new Set<string>();
  for (const raw of value.settings) {
    if (!isRecord(raw)) throw new Error('主题设置项格式无效');
    const id = typeof raw.id === 'string' ? raw.id : '';
    if (!/^[a-z0-9][a-z0-9._-]{0,80}$/.test(id) || seen.has(id)) {
      throw new Error(`主题设置项 id 无效或重复：${id}`);
    }
    seen.add(id);
    const control = raw.control;
    if (typeof control !== 'string' || !SETTING_CONTROLS.includes(control as ThemeSettingControl)) {
      throw new Error(`主题设置项 ${id} 的 control 无效（仅允许 ${SETTING_CONTROLS.join('/')}）`);
    }
    const label = typeof raw.label === 'string' && raw.label.trim().length > 0 ? raw.label.trim() : '';
    if (!label) throw new Error(`主题设置项 ${id} 缺少 label`);

    const definition: ThemeSettingDefinition = { id, control: control as ThemeSettingControl, label };
    if (Array.isArray(raw.tokens)) {
      definition.tokens = raw.tokens.map((token) => {
        if (typeof token !== 'string' || !CSS_VAR_PATTERN.test(token)) {
          throw new Error(`主题设置项 ${id} 的 tokens 含非法变量名（须为 --小写字母数字连字符）`);
        }
        return token;
      });
      if (definition.tokens.length === 0) delete definition.tokens;
    }
    if (typeof raw.className === 'string' && raw.className.trim().length > 0) {
      definition.className = raw.className.trim();
    }
    if (typeof raw.default === 'string' || typeof raw.default === 'number' || typeof raw.default === 'boolean') {
      definition.default = raw.default;
    }
    for (const key of ['min', 'max', 'step'] as const) {
      const bound = raw[key];
      if (bound === undefined) continue;
      if (typeof bound !== 'number' || !Number.isFinite(bound)) {
        throw new Error(`主题设置项 ${id} 的 ${key} 必须是有限数值`);
      }
      definition[key] = bound;
    }
    if (Array.isArray(raw.options)) {
      definition.options = raw.options.map((option) => {
        if (!isRecord(option) || typeof option.label !== 'string' || typeof option.value !== 'string') {
          throw new Error(`主题设置项 ${id} 的 options 格式无效`);
        }
        return { label: option.label, value: option.value };
      });
    }
    settings.push(definition);
  }
  if (settings.length === 0) throw new Error('主题设置 schema 为空');
  const title = typeof value.title === 'string' && value.title.trim().length > 0 ? value.title.trim() : '主题设置';
  return { title, settings };
}
