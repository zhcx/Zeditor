/**
 * 代码文件的 Monaco 语言模式映射。
 *
 * 编辑器此前对所有文档都使用 markdown 语言，打开 .ts / .py / .rs 等代码文件时
 * 没有任何语法高亮。这里按文件扩展名推断 Monaco language id，让代码文件获得
 * 关键字/字符串/注释着色、括号匹配与缩进等编辑器能力。
 *
 * 未在表中的扩展名（如 .txt / .log / 无扩展名）保持 markdown，兼容原有行为；
 * Monaco 未内置 token 规则的语言（diff / toml 等）落到 plaintext 或近似语言。
 */

/** 已在 monacoLanguages 中加载 language contribution 或自定义注册的 Monaco 语言 id。 */
export const CODE_LANGUAGE_IDS = [
  'bat', 'cpp', 'csharp', 'css', 'dart', 'dockerfile', 'elixir', 'fsharp',
  'go', 'html', 'ini', 'java', 'javascript', 'json', 'julia', 'kotlin',
  'less', 'lua', 'markdown', 'mdx', 'objective-c', 'perl', 'php',
  'plaintext', 'powershell', 'python', 'r', 'ruby', 'rust', 'scala', 'scss',
  'shell', 'sql', 'swift', 'typescript', 'vb', 'xml', 'yaml',
] as const;

export type CodeLanguageId = typeof CODE_LANGUAGE_IDS[number];

/** 扩展名到 Monaco language id 的映射（均为小写，不含点）。 */
const EXTENSION_LANGUAGE: Readonly<Record<string, CodeLanguageId>> = {
  // 文档 / 纯文本（保持原有 markdown 行为）
  md: 'markdown', markdown: 'markdown', mdx: 'mdx',
  txt: 'markdown', text: 'markdown', log: 'markdown',

  // 数据与配置
  json: 'json', jsonl: 'json', jsonc: 'json',
  xml: 'xml', xsl: 'xml', xsd: 'xml',
  yaml: 'yaml', yml: 'yaml',
  toml: 'ini', ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'ini', env: 'ini',
  csv: 'plaintext', tsv: 'plaintext', diff: 'plaintext', patch: 'plaintext',

  // Web
  html: 'html', htm: 'html', xhtml: 'html',
  css: 'css', scss: 'scss', sass: 'scss', less: 'less',
  js: 'javascript', cjs: 'javascript', mjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', cts: 'typescript', mts: 'typescript', tsx: 'typescript',
  vue: 'html', svelte: 'html',

  // 编译型 / 系统语言
  c: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', h: 'cpp', hpp: 'cpp',
  m: 'objective-c', mm: 'objective-c',
  cs: 'csharp',
  go: 'go', java: 'java', groovy: 'java',
  kt: 'kotlin', kts: 'kotlin',
  scala: 'scala', swift: 'swift', vb: 'vb',
  rs: 'rust', php: 'php', pl: 'perl', pm: 'perl', r: 'r',

  // 脚本 / 动态语言
  py: 'python', rb: 'ruby', lua: 'lua', jl: 'julia',
  dart: 'dart', ex: 'elixir', exs: 'elixir', fs: 'fsharp', fsx: 'fsharp',
  sh: 'shell', bash: 'shell', zsh: 'shell', fish: 'shell',
  bat: 'bat', cmd: 'bat', ps1: 'powershell',
  sql: 'sql', dockerfile: 'dockerfile', makefile: 'shell',
};

/** 无扩展名但语义明确的文件名（小写）。 */
const EXACT_NAME_LANGUAGE: Readonly<Record<string, CodeLanguageId>> = {
  dockerfile: 'dockerfile',
  makefile: 'shell',
  '.env': 'ini',
  '.gitignore': 'ini',
  '.gitattributes': 'ini',
};

const LANGUAGE_LABELS: Readonly<Record<CodeLanguageId, string>> = {
  bat: 'Batch',
  cpp: 'C++',
  csharp: 'C#',
  css: 'CSS',
  dart: 'Dart',
  dockerfile: 'Dockerfile',
  elixir: 'Elixir',
  fsharp: 'F#',
  go: 'Go',
  html: 'HTML',
  ini: 'INI',
  java: 'Java',
  javascript: 'JavaScript',
  json: 'JSON',
  julia: 'Julia',
  kotlin: 'Kotlin',
  less: 'Less',
  lua: 'Lua',
  markdown: 'Markdown',
  mdx: 'MDX',
  'objective-c': 'Objective-C',
  perl: 'Perl',
  php: 'PHP',
  plaintext: 'Plain Text',
  powershell: 'PowerShell',
  python: 'Python',
  r: 'R',
  ruby: 'Ruby',
  rust: 'Rust',
  scala: 'Scala',
  scss: 'SCSS',
  shell: 'Shell',
  sql: 'SQL',
  swift: 'Swift',
  typescript: 'TypeScript',
  vb: 'Visual Basic',
  xml: 'XML',
  yaml: 'YAML',
};

const EXTENSION_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  c: 'C',
  h: 'C/C++ Header',
  jsx: 'JSX',
  tsx: 'TSX',
  vue: 'Vue',
  svelte: 'Svelte',
  toml: 'TOML',
  jsonc: 'JSONC',
  jsonl: 'JSONL',
  groovy: 'Groovy',
  csv: 'CSV',
  tsv: 'TSV',
  diff: 'Diff',
  patch: 'Patch',
};

function basenameLower(path: string): string {
  return path.split(/[\\/]/).pop()?.toLowerCase() ?? path.toLowerCase();
}

function ownLookup<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/**
 * 根据文件路径推断 Monaco language id。
 * 返回值保证是 CODE_LANGUAGE_IDS 中的成员（plaintext 为 Monaco 内置）。
 */
export function resolveCodeLanguage(path: string | null | undefined): CodeLanguageId {
  if (!path) return 'markdown';
  const name = basenameLower(path);
  const exact = ownLookup(EXACT_NAME_LANGUAGE, name);
  if (exact) return exact;
  if (/^\.env(?:\.|$)/.test(name)) return 'ini';
  if (/^dockerfile(?:\.|$)/.test(name)) return 'dockerfile';
  if (/^makefile(?:\.|$)/.test(name)) return 'shell';
  const dot = name.lastIndexOf('.');
  if (dot < 0) return 'markdown';
  return ownLookup(EXTENSION_LANGUAGE, name.slice(dot + 1)) ?? 'markdown';
}

/**
 * 是否为纯代码/配置文件（使用源码高亮与 4 空格缩进，并关闭 Markdown 专属编辑增强）。
 * `.mdx` 作为带 JSX 的 Markdown 文档仍保留 Markdown 编辑模式，同时享受 MDX 语法高亮。
 */
export function isCodeFile(path: string | null | undefined): boolean {
  const language = resolveCodeLanguage(path);
  return language !== 'markdown' && language !== 'mdx';
}

/** 返回代码文件面向用户的语言展示名；Markdown 与普通文本返回 null。 */
export function codeLanguageLabel(path: string | null | undefined): string | null {
  if (!path || !isCodeFile(path)) return null;
  const name = basenameLower(path);
  if (/^makefile(?:\.|$)/.test(name)) return 'Makefile';
  if (/^\.env(?:\.|$)/.test(name)) return 'Env';
  if (name === '.gitignore' || name === '.gitattributes') return 'Git Config';
  const dot = name.lastIndexOf('.');
  if (dot >= 0) {
    const override = ownLookup(EXTENSION_LABEL_OVERRIDES, name.slice(dot + 1));
    if (override) return override;
  }
  return LANGUAGE_LABELS[resolveCodeLanguage(path)];
}
