/**
 * cm6SlashCommands — CodeMirror 6 统一内核斜杠命令（`/`）定义与匹配纯函数。
 *
 * 仅包含纯数据与纯逻辑（不触碰 DOM），供 cm6SlashMenu 视图层与单元测试复用：
 * - 命令元数据（分组、语义色调、图标键、描述、预览规格）；
 * - 中英文 / 拼音模糊检索与加权排序；
 * - 最近使用记录（localStorage，失败时静默降级）；
 * - 触发位匹配、分组装配与替换范围计算。
 *
 * 仅在行首或空白之后触发，绝不误伤 URL（`https://`）或路径（`docs/api`）。
 */

export type Cm6SlashCommandGroup = 'heading' | 'list' | 'block' | 'callout' | 'media' | 'insert';

export type Cm6SlashCommandTone =
  | 'accent'
  | 'green'
  | 'amber'
  | 'red'
  | 'violet'
  | 'teal'
  | 'neutral';

export type Cm6SlashPreviewKind =
  | 'heading'
  | 'list'
  | 'todo'
  | 'quote'
  | 'code'
  | 'table'
  | 'math'
  | 'hr'
  | 'callout'
  | 'mermaid'
  | 'image'
  | 'wikilink'
  | 'embed'
  | 'toc'
  | 'date';

export interface Cm6SlashPreview {
  kind: Cm6SlashPreviewKind;
  /** 主要示例文本（标题 / 引用 / 公式等） */
  sample?: string;
  /** 标题级别（heading 预览用） */
  level?: number;
  /** 列表 / 待办 / 引用行 */
  lines?: string[];
  ordered?: boolean;
  checked?: boolean[];
  /** 代码 / Mermaid 示例源码 */
  code?: string;
  lang?: string;
  /** 表格示例数据（首行为表头） */
  rows?: string[][];
  /** 标注类型 */
  tone?: 'note' | 'tip' | 'warning' | 'danger';
}

export interface Cm6SlashCommand {
  id: string;
  label: string;
  detail: string;
  description: string;
  group: Cm6SlashCommandGroup;
  tone: Cm6SlashCommandTone;
  /** 图标键，由 cm6SlashMenu 的图标渲染器解释 */
  icon: string;
  /** block：替换整行前缀（如已有 `- ` / `## ` 时自动改写）；inline：仅替换 `/query` */
  placement: 'block' | 'inline';
  keywords: readonly string[];
  preview: Cm6SlashPreview;
  /** 生成插入文本与光标相对起点的偏移（支持动态日期等） */
  build: (now?: Date) => { text: string; caretOffset: number };
}

export const CM6_SLASH_GROUPS: readonly { id: Cm6SlashCommandGroup; label: string }[] = [
  { id: 'heading', label: '标题' },
  { id: 'list', label: '列表' },
  { id: 'block', label: '内容块' },
  { id: 'callout', label: '标注与提示' },
  { id: 'media', label: '媒体与嵌入' },
  { id: 'insert', label: '辅助插入' },
];

export const CM6_SLASH_GROUP_LABELS: Record<string, string> = {
  recent: '最近使用',
  results: '匹配结果',
  heading: '标题',
  list: '列表',
  block: '内容块',
  callout: '标注与提示',
  media: '媒体与嵌入',
  insert: '辅助插入',
};

export const CM6_SLASH_RECENT_STORAGE_KEY = 'zeditor.cm6.slash.recent.v1';
export const CM6_SLASH_RECENT_LIMIT = 4;

function formatToday(now: Date): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const TABLE_TEMPLATE = '| 列一 | 列二 | 列三 |\n| :--- | :---: | ---: |\n| 内容 | 内容 | 内容 |\n\n';
const MERMAID_TEMPLATE = '```mermaid\nflowchart LR\n  A[开始] --> B[处理] --> C[完成]\n```\n\n';

export const CM6_SLASH_COMMANDS: readonly Cm6SlashCommand[] = [
  // ── 标题 ────────────────────────────────────────────────
  {
    id: 'h1',
    label: '一级标题',
    detail: '#',
    description: '文档主标题，用于开启大章节；输入后直接写标题文字。',
    group: 'heading',
    tone: 'accent',
    icon: 'h1',
    placement: 'block',
    keywords: ['h1', 'heading', 'heading1', 'title', '一级标题', '大标题', '标题', 'biaoti', 'yiji'],
    preview: { kind: 'heading', level: 1, sample: '一级标题' },
    build: () => ({ text: '# ', caretOffset: 2 }),
  },
  {
    id: 'h2',
    label: '二级标题',
    detail: '##',
    description: '章节标题，适合划分文章的主要小节。',
    group: 'heading',
    tone: 'accent',
    icon: 'h2',
    placement: 'block',
    keywords: ['h2', 'heading', 'heading2', 'subtitle', '二级标题', '小标题', '标题', 'biaoti', 'erji'],
    preview: { kind: 'heading', level: 2, sample: '二级标题' },
    build: () => ({ text: '## ', caretOffset: 3 }),
  },
  {
    id: 'h3',
    label: '三级标题',
    detail: '###',
    description: '小节内的分点标题，保持层级清晰。',
    group: 'heading',
    tone: 'accent',
    icon: 'h3',
    placement: 'block',
    keywords: ['h3', 'heading', 'heading3', '三级标题', '子标题', '标题', 'biaoti', 'sanji'],
    preview: { kind: 'heading', level: 3, sample: '三级标题' },
    build: () => ({ text: '### ', caretOffset: 4 }),
  },
  {
    id: 'h4',
    label: '四级标题',
    detail: '####',
    description: '最细粒度的段落标题，适合技术文档与笔记。',
    group: 'heading',
    tone: 'accent',
    icon: 'h4',
    placement: 'block',
    keywords: ['h4', 'heading', 'heading4', '四级标题', '标题', 'biaoti', 'siji'],
    preview: { kind: 'heading', level: 4, sample: '四级标题' },
    build: () => ({ text: '#### ', caretOffset: 5 }),
  },

  // ── 列表 ────────────────────────────────────────────────
  {
    id: 'ul',
    label: '无序列表',
    detail: '- ',
    description: '用圆点罗列并列要点；回车自动续写下一项，空项回车退出。',
    group: 'list',
    tone: 'green',
    icon: 'bullet-list',
    placement: 'block',
    keywords: ['ul', 'list', 'bullet', 'unordered', '无序列表', '项目符号', '列表', 'wuxu', 'liebiao'],
    preview: { kind: 'list', lines: ['第一项要点', '第二项要点', '第三项要点'] },
    build: () => ({ text: '- ', caretOffset: 2 }),
  },
  {
    id: 'ol',
    label: '有序列表',
    detail: '1. ',
    description: '按顺序编号；回车自动递增下一个序号。',
    group: 'list',
    tone: 'green',
    icon: 'ordered-list',
    placement: 'block',
    keywords: ['ol', 'ordered', 'order', 'number', 'ordered-list', '有序列表', '编号列表', '编号', '列表', 'youxu', 'bianhao'],
    preview: { kind: 'list', ordered: true, lines: ['第一步', '第二步', '第三步'] },
    build: () => ({ text: '1. ', caretOffset: 3 }),
  },
  {
    id: 'todo',
    label: '任务清单',
    detail: '- [ ] ',
    description: '可勾选的待办事项；回车自动续写，空项回车退出。',
    group: 'list',
    tone: 'green',
    icon: 'todo',
    placement: 'block',
    keywords: ['todo', 'task', 'check', 'checkbox', 'checklist', '任务清单', '待办事项', '待办', '任务', '清单', 'renwu', 'daiban'],
    preview: { kind: 'todo', lines: ['已完成事项', '待办事项'], checked: [true, false] },
    build: () => ({ text: '- [ ] ', caretOffset: 6 }),
  },

  // ── 内容块 ──────────────────────────────────────────────
  {
    id: 'quote',
    label: '引用块',
    detail: '> ',
    description: '摘录金句、来源或他人观点，以左侧竖线区分正文。',
    group: 'block',
    tone: 'amber',
    icon: 'quote',
    placement: 'block',
    keywords: ['quote', 'blockquote', '引用块', '引用', '摘录', 'yinyong'],
    preview: { kind: 'quote', lines: ['引用一段值得强调的文字。', '—— 出处'] },
    build: () => ({ text: '> ', caretOffset: 2 }),
  },
  {
    id: 'code',
    label: '代码块',
    detail: '```ts',
    description: '带语法高亮的围栏代码块，光标自动落入代码区。',
    group: 'block',
    tone: 'violet',
    icon: 'code',
    placement: 'block',
    keywords: ['code', 'codeblock', 'fence', 'snippet', '代码块', '代码', 'daima'],
    preview: { kind: 'code', lang: 'ts', code: 'const hello = (name: string) => `你好，${name}`;' },
    build: () => {
      const text = '```ts\n\n```\n';
      return { text, caretOffset: 6 };
    },
  },
  {
    id: 'table',
    label: 'Markdown 表格',
    detail: '3×3',
    description: '插入带表头与对齐样式的三列空表格，直接替换占位文字即可。',
    group: 'block',
    tone: 'teal',
    icon: 'table',
    placement: 'block',
    keywords: ['table', 'grid', 'gfm', '表格', 'biaoge'],
    preview: { kind: 'table', rows: [['列一', '列二', '列三'], ['内容', '居中', '右对齐']] },
    build: () => ({ text: TABLE_TEMPLATE, caretOffset: TABLE_TEMPLATE.length }),
  },
  {
    id: 'math',
    label: '数学公式',
    detail: '$$ LaTeX $$',
    description: '插入块级 LaTeX 公式，使用 KaTeX 实时渲染。',
    group: 'block',
    tone: 'violet',
    icon: 'math',
    placement: 'block',
    keywords: ['math', 'latex', 'katex', 'formula', 'equation', '公式', '数学', '块级公式', 'gongshi'],
    preview: { kind: 'math', sample: '\\sum_{i=1}^{n} x_i = \\frac{n(n+1)}{2}' },
    build: () => {
      const text = '$$\n\\sum_{i=1}^{n} x_i\n$$\n';
      return { text, caretOffset: 3 };
    },
  },
  {
    id: 'hr',
    label: '分割线',
    detail: '---',
    description: '用一条水平线分隔上下文内容。',
    group: 'block',
    tone: 'neutral',
    icon: 'hr',
    placement: 'block',
    keywords: ['hr', 'divider', 'separator', 'line', '分割线', '分隔线', 'fengexian'],
    preview: { kind: 'hr' },
    build: () => ({ text: '---\n', caretOffset: 4 }),
  },

  // ── 标注与提示 ───────────────────────────────────────────
  {
    id: 'note',
    label: '提示标注',
    detail: '> [!NOTE]',
    description: '中性的补充说明或背景信息，蓝色左侧框线呈现。',
    group: 'callout',
    tone: 'accent',
    icon: 'note',
    placement: 'block',
    keywords: ['note', 'callout', 'info', '提示块', '提示标注', '备注', '标注', '提示', 'tishi'],
    preview: { kind: 'callout', tone: 'note', sample: '提示标题', lines: ['在此输入提示正文内容。'] },
    build: () => {
      const text = '> [!NOTE] 提示标题\n> 在此输入提示正文内容。\n';
      return { text, caretOffset: 10 };
    },
  },
  {
    id: 'tip',
    label: '技巧标注',
    detail: '> [!TIP]',
    description: '强调实用技巧、最佳实践或快捷操作，绿色左侧框线呈现。',
    group: 'callout',
    tone: 'green',
    icon: 'tip',
    placement: 'block',
    keywords: ['tip', 'callout', 'hint', '技巧', '提示块', '技巧标注', '提示', '标注', 'jiqiao'],
    preview: { kind: 'callout', tone: 'tip', sample: '技巧标题', lines: ['按住 Shift 可连续勾选多个任务。'] },
    build: () => {
      const text = '> [!TIP] 提示标题\n> 在此输入提示正文内容。\n';
      return { text, caretOffset: 9 };
    },
  },
  {
    id: 'warning',
    label: '警告标注',
    detail: '> [!WARNING]',
    description: '提醒重要风险、前置条件或容易忽略的事项，琥珀色左侧框线呈现。',
    group: 'callout',
    tone: 'amber',
    icon: 'warning',
    placement: 'block',
    keywords: ['warning', 'alert', 'caution', 'callout', '警告块', '警告标注', '注意', '警告', '风险', 'jinggao'],
    preview: { kind: 'callout', tone: 'warning', sample: '注意事项', lines: ['在此输入重要风险说明。'] },
    build: () => {
      const text = '> [!WARNING] 注意事项\n> 在此输入重要风险说明。\n';
      return { text, caretOffset: 13 };
    },
  },
  {
    id: 'danger',
    label: '危险标注',
    detail: '> [!DANGER]',
    description: '标记不可逆操作或严重错误，红色左侧框线呈现。',
    group: 'callout',
    tone: 'red',
    icon: 'danger',
    placement: 'block',
    keywords: ['danger', 'error', 'caution', 'callout', '危险块', '危险标注', '危险', '禁止', 'weixian'],
    preview: { kind: 'callout', tone: 'danger', sample: '危险操作', lines: ['删除后无法恢复，请先确认备份。'] },
    build: () => {
      const text = '> [!DANGER] 危险操作\n> 请在此说明不可逆操作的风险。\n';
      return { text, caretOffset: 12 };
    },
  },

  // ── 媒体与嵌入 ───────────────────────────────────────────
  {
    id: 'image',
    label: '图片',
    detail: '![描述](地址)',
    description: '插入图片语法，光标落在描述处；粘贴图片或拖拽文件会自动填好地址。',
    group: 'media',
    tone: 'teal',
    icon: 'image',
    placement: 'inline',
    keywords: ['image', 'img', 'picture', 'photo', '图片', '图片描述', '插图', 'tupian'],
    preview: { kind: 'image', sample: '图片描述', lines: ['支持 PNG / JPG / WebP / GIF'] },
    build: () => ({ text: '![图片描述](图片地址)', caretOffset: 2 }),
  },
  {
    id: 'wikilink',
    label: '双链笔记',
    detail: '[[笔记]]',
    description: '链接到知识库中的另一篇笔记，输入 [[ 后同样可补全。',
    group: 'media',
    tone: 'accent',
    icon: 'wikilink',
    placement: 'inline',
    keywords: ['wiki', 'wikilink', 'link', 'note', '双链', '双链笔记', '笔记链接', '笔记', '链接', 'shuanglian'],
    preview: { kind: 'wikilink', sample: '周工作计划', lines: ['点击可跳转到对应笔记'] },
    build: () => ({ text: '[[]]', caretOffset: 2 }),
  },
  {
    id: 'embed',
    label: '笔记嵌入',
    detail: '![[笔记]]',
    description: '把另一篇笔记的内容嵌入到当前位置，原笔记更新后同步变化。',
    group: 'media',
    tone: 'violet',
    icon: 'embed',
    placement: 'inline',
    keywords: ['embed', 'transclude', 'wiki', '嵌入', '笔记嵌入', '卡片嵌入', '嵌入笔记', 'qianru'],
    preview: { kind: 'embed', sample: '会议纪要', lines: ['原笔记内容将实时显示在此处'] },
    build: () => ({ text: '![[]]', caretOffset: 3 }),
  },
  {
    id: 'mermaid',
    label: 'Mermaid 图表',
    detail: '```mermaid',
    description: '用文本绘制流程图、时序图、甘特图，实时渲染为 SVG。',
    group: 'media',
    tone: 'green',
    icon: 'mermaid',
    placement: 'block',
    keywords: ['mermaid', 'diagram', 'flowchart', 'chart', '流程图', '图表', 'liuchengtu'],
    preview: { kind: 'mermaid', code: 'flowchart LR\n  A[开始] --> B[处理]\n  B --> C[完成]' },
    build: () => ({ text: MERMAID_TEMPLATE, caretOffset: MERMAID_TEMPLATE.length }),
  },

  // ── 辅助插入 ─────────────────────────────────────────────
  {
    id: 'toc',
    label: '自动目录',
    detail: '[TOC]',
    description: '根据全文标题自动生成可跳转目录。',
    group: 'insert',
    tone: 'neutral',
    icon: 'toc',
    placement: 'block',
    keywords: ['toc', 'outline', 'catalog', '自动目录', '目录', '大纲', 'mulu'],
    preview: { kind: 'toc' },
    build: () => ({ text: '[TOC]\n', caretOffset: 6 }),
  },
  {
    id: 'date',
    label: '今日日期',
    detail: 'YYYY-MM-DD',
    description: '插入今天的日期，便于记录日志与会议纪要。',
    group: 'insert',
    tone: 'amber',
    icon: 'date',
    placement: 'inline',
    keywords: ['date', 'today', 'time', 'day', '今日日期', '今天', '日期', 'riqi'],
    preview: { kind: 'date' },
    build: (now = new Date()) => {
      const dateStr = formatToday(now);
      return { text: dateStr, caretOffset: dateStr.length };
    },
  },
];

const COMMAND_INDEX = new Map(CM6_SLASH_COMMANDS.map((cmd, index) => [cmd.id, { cmd, index }]));

export function findSlashCommand(id: string): Cm6SlashCommand | undefined {
  return COMMAND_INDEX.get(id)?.cmd;
}

export interface SlashTriggerMatch {
  query: string;
  /** `/` 符号在当前行内的起始列索引（0-indexed） */
  triggerOffsetInLine: number;
}

/**
 * 检查光标前的行文本是否处于合法的 `/` 斜杠命令触发位。
 * 规则：`/` 必须位于行首或空白字符后，其后仅允许中英文、数字或 `-`。
 */
export function matchSlashCommandTrigger(lineTextBeforeCursor: string): SlashTriggerMatch | null {
  const match = /(?:^|[\s\u3000])\/([A-Za-z0-9\u4e00-\u9fff-]*)$/.exec(lineTextBeforeCursor);
  if (!match) return null;
  const slashIdx = lineTextBeforeCursor.lastIndexOf('/');
  if (slashIdx < 0) return null;
  return {
    query: match[1] ?? '',
    triggerOffsetInLine: slashIdx,
  };
}

function asciiSubsequenceScore(needle: string, haystack: string): number | null {
  if (!needle || /[^a-z0-9-]/.test(needle)) return null;
  let cursor = 0;
  let gaps = 0;
  let lastMatch = -1;
  for (const ch of needle) {
    const found = haystack.indexOf(ch, cursor);
    if (found < 0) return null;
    if (lastMatch >= 0) gaps += found - lastMatch - 1;
    lastMatch = found;
    cursor = found + 1;
  }
  return Math.max(20, 46 - gaps * 3 - Math.max(0, haystack.length - needle.length));
}

/** 单条命令的匹配得分；null 表示不匹配。得分越高越靠前。 */
export function scoreSlashCommand(command: Cm6SlashCommand, rawQuery: string): number | null {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return 0;
  const id = command.id.toLowerCase();
  const label = command.label.toLowerCase();
  const detail = command.detail.toLowerCase();
  const description = command.description.toLowerCase();
  let best: number | null = null;
  const consider = (score: number) => {
    best = best === null ? score : Math.max(best, score);
  };

  if (id === query) consider(120);
  else if (id.startsWith(query)) consider(100 - (id.length - query.length) * 0.5);
  else if (id.includes(query)) consider(82 - (id.indexOf(query) || 0));

  if (label === query) consider(118);
  else if (label.startsWith(query)) consider(104);
  else if (label.includes(query)) consider(84);

  for (const rawKeyword of command.keywords) {
    const keyword = rawKeyword.toLowerCase();
    if (keyword === query) consider(96);
    else if (keyword.startsWith(query)) consider(88);
    else if (keyword.includes(query)) consider(72);
  }

  if (detail.includes(query)) consider(48);
  if (description.includes(query)) consider(40);

  const subsequenceTargets = [id, label, ...command.keywords.map((kw) => kw.toLowerCase())];
  for (const target of subsequenceTargets) {
    const sub = asciiSubsequenceScore(query, target);
    if (sub !== null) {
      consider(sub);
      break;
    }
  }
  return best;
}

/** 按相关度返回匹配命令（稳定排序：得分降序，同分按原始定义顺序）。 */
export function searchSlashCommands(query: string): Cm6SlashCommand[] {
  const trimmed = query.trim();
  if (!trimmed) return [...CM6_SLASH_COMMANDS];
  const scored: { cmd: Cm6SlashCommand; score: number; order: number }[] = [];
  for (const cmd of CM6_SLASH_COMMANDS) {
    const score = scoreSlashCommand(cmd, trimmed);
    if (score === null) continue;
    scored.push({ cmd, score, order: COMMAND_INDEX.get(cmd.id)!.index });
  }
  scored.sort((a, b) => (b.score - a.score) || (a.order - b.order));
  return scored.map((entry) => entry.cmd);
}

/** 兼容旧调用：返回按相关度排序的匹配命令。 */
export function filterSlashCommands(query: string): Cm6SlashCommand[] {
  return searchSlashCommands(query);
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

/** 将 query 在文本中首次/全部出现的位置拆分为可高亮片段（大小写不敏感）。 */
export function splitHighlightSegments(text: string, rawQuery: string): HighlightSegment[] {
  const query = rawQuery.trim();
  if (!query) return [{ text, match: false }];
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const found = lowerText.indexOf(lowerQuery, cursor);
    if (found < 0) {
      segments.push({ text: text.slice(cursor), match: false });
      break;
    }
    if (found > cursor) segments.push({ text: text.slice(cursor, found), match: false });
    segments.push({ text: text.slice(found, found + query.length), match: true });
    cursor = found + query.length;
  }
  if (!segments.length) segments.push({ text, match: false });
  return segments;
}

export interface Cm6SlashMenuSection {
  id: string;
  label: string;
  items: Cm6SlashCommand[];
}

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** 读取最近使用的命令 id（已过滤失效 id，最多保留 CM6_SLASH_RECENT_LIMIT 条）。 */
export function loadRecentSlashCommands(): string[] {
  const storage = safeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(CM6_SLASH_RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string' || seen.has(item) || !COMMAND_INDEX.has(item)) continue;
      seen.add(item);
      result.push(item);
      if (result.length >= CM6_SLASH_RECENT_LIMIT) break;
    }
    return result;
  } catch {
    return [];
  }
}

/** 记录一次使用，返回更新后的最近列表（写入失败时静默忽略）。 */
export function rememberSlashCommand(id: string, existing?: readonly string[]): string[] {
  if (!COMMAND_INDEX.has(id)) return existing ? [...existing] : loadRecentSlashCommands();
  const current = existing ?? loadRecentSlashCommands();
  const next = [id, ...current.filter((item) => item !== id)].slice(0, CM6_SLASH_RECENT_LIMIT);
  const storage = safeStorage();
  if (storage) {
    try {
      storage.setItem(CM6_SLASH_RECENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* 隐私模式 / 配额不足时不影响菜单使用 */
    }
  }
  return next;
}

/**
 * 装配菜单分区：
 * - query 为空：先「最近使用」（若有），再按分组顺序展示全部命令；
 * - query 非空：所有匹配项合并为「匹配结果」，按相关度降序。
 */
export function buildSlashMenuSections(query: string, recentIds: readonly string[] = []): Cm6SlashMenuSection[] {
  const trimmed = query.trim();
  if (trimmed) {
    const items = searchSlashCommands(trimmed);
    return items.length ? [{ id: 'results', label: CM6_SLASH_GROUP_LABELS.results, items }] : [];
  }
  const sections: Cm6SlashMenuSection[] = [];
  const seenRecent = new Set<string>();
  const recentItems: Cm6SlashCommand[] = [];
  for (const id of recentIds) {
    if (seenRecent.has(id)) continue;
    const cmd = findSlashCommand(id);
    if (!cmd) continue;
    seenRecent.add(id);
    recentItems.push(cmd);
    if (recentItems.length >= CM6_SLASH_RECENT_LIMIT) break;
  }
  if (recentItems.length) {
    sections.push({ id: 'recent', label: CM6_SLASH_GROUP_LABELS.recent, items: recentItems });
  }
  for (const group of CM6_SLASH_GROUPS) {
    const items = CM6_SLASH_COMMANDS.filter((cmd) => cmd.group === group.id);
    if (items.length) sections.push({ id: group.id, label: group.label, items });
  }
  return sections;
}

/**
 * 计算替换起点：块级命令允许改写整行前缀（已有标题井号 / 列表标记 / 引用标记）。
 * 行内命令或前缀含其它文字时仅替换 `/query` 本身。
 */
export function findSlashReplacementStart(
  docLinePrefix: string,
  lineFrom: number,
  slashFrom: number,
  command: Cm6SlashCommand,
): number {
  if (command.placement !== 'block') return slashFrom;
  const prefix = docLinePrefix.slice(0, Math.max(0, slashFrom - lineFrom));
  if (/^\s*$/.test(prefix)) return slashFrom;
  if (command.group === 'heading' && /^\s*#{1,6}\s*$/.test(prefix)) return lineFrom;
  if (command.group === 'list' && /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?$/.test(prefix)) return lineFrom;
  if (command.group === 'callout' && /^\s*>\s+$/.test(prefix)) return lineFrom;
  if (command.id === 'quote' && /^\s*>\s+$/.test(prefix)) return lineFrom;
  return slashFrom;
}

export interface SlashReplacement {
  from: number;
  to: number;
  insert: string;
  /** 插入后光标的绝对位置 */
  cursor: number;
}

export function buildSlashReplacement(
  docLinePrefix: string,
  lineFrom: number,
  slashFrom: number,
  cursorPos: number,
  command: Cm6SlashCommand,
  now?: Date,
): SlashReplacement {
  const from = findSlashReplacementStart(docLinePrefix, lineFrom, slashFrom, command);
  const built = command.build(now);
  return { from, insert: built.text, cursor: from + built.caretOffset, to: cursorPos };
}
