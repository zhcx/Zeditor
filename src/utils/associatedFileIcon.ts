/**
 * associatedFileIcon — 将文件名/扩展名映射到 Zeditor 5 大关联文件图标分组。
 * 纯函数，无 DOM 依赖，供应用内文件图标（打开的编辑器/标签栏/文件树）与设置页共享。
 */

export type AssociatedFileGroupId =
  | 'Zeditor.Markdown'
  | 'Zeditor.Text'
  | 'Zeditor.Code'
  | 'Zeditor.Script'
  | 'Zeditor.Canvas';

const MARKDOWN_EXTS = new Set(['md', 'markdown', 'mdx']);
const TEXT_EXTS = new Set(['txt', 'text', 'log', 'diff', 'patch', 'csv', 'tsv']);
const SCRIPT_EXTS = new Set([
  'sh', 'bash', 'zsh', 'fish', 'bat', 'cmd', 'ps1', 'psm1', 'psd1',
  'vbs', 'vbe', 'wsf', 'wsh', 'jse',
]);
const CANVAS_EXTS = new Set(['canvas']);
const CODE_EXTS = new Set([
  'json', 'jsonl', 'jsonc', 'xml', 'xsl', 'xsd',
  'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'env',
  'html', 'htm', 'xhtml',
  'c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'm', 'mm', 'cs',
  'dart', 'ex', 'exs', 'fs', 'fsx', 'go', 'groovy',
  'java', 'js', 'cjs', 'mjs', 'jsx', 'jl', 'kt', 'kts', 'lua',
  'php', 'pl', 'pm', 'py', 'r', 'rb', 'rs', 'scala', 'swift',
  'ts', 'cts', 'mts', 'tsx', 'vb', 'vue', 'svelte',
  'css', 'scss', 'sass', 'less',
  'sql',
]);

export function resolveAssociatedFileGroup(
  filename: string,
  options: { defaultMarkdownWhenNoExt?: boolean } = {},
): AssociatedFileGroupId | null {
  const base = filename.split(/[\\/]/).pop()?.trim().toLowerCase() ?? '';
  if (!base) return options.defaultMarkdownWhenNoExt ? 'Zeditor.Markdown' : null;
  if (/^\.env(?:\.|$)/.test(base)) return 'Zeditor.Code';
  if (/^(?:dockerfile|makefile)$/.test(base)) return 'Zeditor.Code';

  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) {
    return options.defaultMarkdownWhenNoExt ? 'Zeditor.Markdown' : null;
  }
  const ext = base.slice(dotIdx + 1);
  if (MARKDOWN_EXTS.has(ext)) return 'Zeditor.Markdown';
  if (CANVAS_EXTS.has(ext)) return 'Zeditor.Canvas';
  if (TEXT_EXTS.has(ext)) return 'Zeditor.Text';
  if (SCRIPT_EXTS.has(ext)) return 'Zeditor.Script';
  if (CODE_EXTS.has(ext)) return 'Zeditor.Code';
  return null;
}
