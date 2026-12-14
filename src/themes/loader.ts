// 主题文件加载器：解析/校验/打包主题目录产物 + 未知主题 id 回退解析。
//
// 纯函数模块（无 DOM、无 vite ?raw import），node --test 可直接测试。
// 阶段 1 定位：themes/builtin/* 是规范产物（themeLoader.test.ts 经 fs 读取校验），
//             运行时注册表仍走 index.ts 的私有 defineTheme（避免 ?raw 破坏 node 可测性）；
//             resolveUnknownTheme 被 apply.ts 接入（未知/遗留主题 id 回退旗舰）。
// 阶段 2 的自定义主题加载（Rust scan + 运行时文件读取）将复用 parseThemeFiles
//             把主题目录解析成 ThemeFileBundle，再交由 defineTheme 构建 ThemeDefinition。

import {
  parseThemeManifest,
  assertThemeCssSafe,
  assertThemeByteSize,
  LIGHT_CSS_FILE,
  DARK_CSS_FILE,
  EXPORT_CSS_FILE,
  type ThemeManifest,
  type ThemeMode,
} from './schema.ts';

/** 主题目录文件的原始内容（manifest + 各模式 CSS + 导出 CSS），由调用方从 fs / 打包器读入。 */
export interface ThemeSourceFiles {
  manifest: string;
  lightCss?: string;
  darkCss?: string;
  exportCss?: string;
}

/** 解析后的主题文件包：manifest + 各模式 CSS 变量表 + 导出 CSS 原文。 */
export interface ThemeFileBundle {
  manifest: ThemeManifest;
  varsByMode: Partial<Record<ThemeMode, Record<string, string>>>;
  exportCss?: string;
}

/**
 * 从 `:root { ... }` 块提取 `--key: value` 声明，返回键去掉 `--` 前缀的变量表。
 * 与 apply.ts 的行内注入模型一致（变量挂在 :root/html）；只取 :root，元素级选择器不参与。
 */
export function extractRootVars(css: string): Record<string, string> {
  const vars: Record<string, string> = {};
  const rootBlock = /:root\s*\{([^}]*)\}/g;
  let block: RegExpExecArray | null;
  while ((block = rootBlock.exec(css)) !== null) {
    const decl = /(--[\w-]+)\s*:\s*([^;]+);?/g;
    let item: RegExpExecArray | null;
    while ((item = decl.exec(block[1])) !== null) {
      const key = item[1].slice(2);
      const value = item[2].trim();
      if (key && value) vars[key] = value;
    }
  }
  return vars;
}

/**
 * 解析并校验主题文件包。任一文件非法（manifest 格式 / CSS 安全 / 大小 / 模式与 CSS 对应）
 * 都抛出中文错误，调用方据此回退默认主题。exportCss 原样返回，由调用方注入导出 HTML 的 <style>。
 *
 * 注意：assertThemeByteSize 以字符数近似字节数（主题文件以 ASCII 色值/变量名为主，
 * 2 MiB 上限下该近似足够作为体积护栏；精确字节约束由文件系统调用方负责）。
 */
const utf8ByteLength = (text: string): number => new TextEncoder().encode(text).length;

export function parseThemeFiles(files: ThemeSourceFiles): ThemeFileBundle {
  const manifest = parseThemeManifest(files.manifest);
  assertThemeByteSize(utf8ByteLength(files.manifest), 'manifest.json');

  const varsByMode: Partial<Record<ThemeMode, Record<string, string>>> = {};
  if (files.lightCss !== undefined) {
    assertThemeCssSafe(files.lightCss);
    assertThemeByteSize(utf8ByteLength(files.lightCss), manifest.light ?? LIGHT_CSS_FILE);
    varsByMode.light = extractRootVars(files.lightCss);
  }
  if (files.darkCss !== undefined) {
    assertThemeCssSafe(files.darkCss);
    assertThemeByteSize(utf8ByteLength(files.darkCss), manifest.dark ?? DARK_CSS_FILE);
    varsByMode.dark = extractRootVars(files.darkCss);
  }

  let exportCss: string | undefined;
  if (files.exportCss !== undefined) {
    assertThemeCssSafe(files.exportCss);
    assertThemeByteSize(utf8ByteLength(files.exportCss), manifest.export ?? EXPORT_CSS_FILE);
    exportCss = files.exportCss;
  }

  for (const mode of manifest.modes) {
    if (!varsByMode[mode]) {
      throw new Error(`主题 ${manifest.id} 声明了 ${mode} 模式但缺少对应 CSS 文件`);
    }
  }
  return { manifest, varsByMode, exportCss };
}

/** 旧版 6 套主题（v0.7.2 及更早）到「明亮 / 深色」的迁移映射。 */
const LEGACY_DARK_THEMES = new Set(['midnight', 'paper-dark', 'blue-topaz-dark', 'dark']);

/**
 * 未知/遗留主题 id 的回退解析：已知遗留深色 id 或 -dark 后缀回退深色主题，其余回退明亮主题。
 * 与 apply.ts 既有遗留迁移语义一致（不得回归）；调用方记录回退原因并提示用户。
 */
export function resolveUnknownTheme(
  preference: string,
  fallbackLight: string,
  fallbackDark: string,
): { id: string; mode: ThemeMode } {
  const mode: ThemeMode = LEGACY_DARK_THEMES.has(preference) || preference.endsWith('-dark')
    ? 'dark'
    : 'light';
  return { id: mode === 'light' ? fallbackLight : fallbackDark, mode };
}
