/**
 * cm6SlashCommands — CodeMirror 6 统一内核斜杠命令（`/`）定义与匹配纯函数。
 *
 * 支持中英文模糊筛选（如 `/table` 或 `/表格`、`/callout` 或 `/提示`），
 * 仅在行首或空白之后触发，绝不误伤 URL（`https://`）或路径（`docs/api`）。
 */

export interface Cm6SlashCommand {
  id: string;
  label: string;
  detail: string;
  keywords: readonly string[];
  /** 生成插入文本与光标相对起点的偏移（支持动态日期等） */
  build: (now?: Date) => { text: string; caretOffset: number };
}

function formatToday(now: Date): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export const CM6_SLASH_COMMANDS: readonly Cm6SlashCommand[] = [
  {
    id: 'h1',
    label: '一级标题',
    detail: '# 标题',
    keywords: ['h1', 'heading', 'title', '标题', '一级标题'],
    build: () => ({ text: '# ', caretOffset: 2 }),
  },
  {
    id: 'h2',
    label: '二级标题',
    detail: '## 标题',
    keywords: ['h2', 'heading', 'subtitle', '标题', '二级标题'],
    build: () => ({ text: '## ', caretOffset: 3 }),
  },
  {
    id: 'h3',
    label: '三级标题',
    detail: '### 标题',
    keywords: ['h3', 'heading', '标题', '三级标题'],
    build: () => ({ text: '### ', caretOffset: 4 }),
  },
  {
    id: 'todo',
    label: '任务待办',
    detail: '- [ ] 待办事项',
    keywords: ['todo', 'task', 'check', 'checkbox', '待办', '任务'],
    build: () => ({ text: '- [ ] ', caretOffset: 6 }),
  },
  {
    id: 'table',
    label: 'Markdown 表格',
    detail: '3×2 对齐表格',
    keywords: ['table', 'grid', 'gfm', '表格'],
    build: () => {
      const text = '| 列一 | 列二 | 列三 |\n| :--- | :---: | ---: |\n| 内容 | 内容 | 内容 |\n\n';
      return { text, caretOffset: text.length };
    },
  },
  {
    id: 'callout',
    label: '提示块（Callout）',
    detail: '> [!TIP] 提示',
    keywords: ['callout', 'tip', 'note', 'quote', '提示', '标注'],
    build: () => {
      const text = '> [!TIP] 提示标题\n> 在此输入提示正文内容。\n';
      return { text, caretOffset: 9 };
    },
  },
  {
    id: 'warning',
    label: '警告块（Warning）',
    detail: '> [!WARNING] 注意',
    keywords: ['warning', 'alert', 'caution', 'callout', '警告', '注意'],
    build: () => {
      const text = '> [!WARNING] 注意事项\n> 在此输入重要风险说明。\n';
      return { text, caretOffset: 13 };
    },
  },
  {
    id: 'math',
    label: '块级公式（KaTeX）',
    detail: '$$ LaTeX $$',
    keywords: ['math', 'latex', 'katex', 'formula', '公式', '数学'],
    build: () => {
      const text = '$$\n\\sum_{i=1}^{n} x_i\n$$\n';
      return { text, caretOffset: 3 };
    },
  },
  {
    id: 'mermaid',
    label: 'Mermaid 流程图',
    detail: '```mermaid',
    keywords: ['mermaid', 'diagram', 'flowchart', 'chart', '流程图', '图表'],
    build: () => {
      const text = '```mermaid\nflowchart LR\n  A[开始] --> B[处理] --> C[完成]\n```\n\n';
      return { text, caretOffset: text.length };
    },
  },
  {
    id: 'code',
    label: '代码块',
    detail: '```ts',
    keywords: ['code', 'fence', 'snippet', '代码', '代码块'],
    build: () => {
      const text = '```ts\n\n```\n';
      return { text, caretOffset: 6 };
    },
  },
  {
    id: 'toc',
    label: '自动目录',
    detail: '[TOC]',
    keywords: ['toc', 'outline', '目录', '大纲'],
    build: () => ({ text: '[TOC]\n', caretOffset: 6 }),
  },
  {
    id: 'hr',
    label: '分割线',
    detail: '---',
    keywords: ['hr', 'divider', 'line', '分割线'],
    build: () => ({ text: '---\n', caretOffset: 4 }),
  },
  {
    id: 'date',
    label: '今日日期',
    detail: 'YYYY-MM-DD',
    keywords: ['date', 'today', 'time', '日期', '今天'],
    build: (now = new Date()) => {
      const dateStr = formatToday(now);
      return { text: dateStr, caretOffset: dateStr.length };
    },
  },
  {
    id: 'embed',
    label: 'Wiki 笔记嵌入',
    detail: '![[笔记名称]]',
    keywords: ['embed', 'wiki', 'transclude', 'link', '嵌入', '双链'],
    build: () => ({ text: '![[]]', caretOffset: 3 }),
  },
];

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

export function filterSlashCommands(query: string): Cm6SlashCommand[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...CM6_SLASH_COMMANDS];
  return CM6_SLASH_COMMANDS.filter((cmd) => (
    cmd.id.includes(needle)
    || cmd.label.toLowerCase().includes(needle)
    || cmd.keywords.some((kw) => kw.toLowerCase().includes(needle))
  ));
}
