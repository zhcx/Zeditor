/**
 * selectionBubble — CM6 选中文本浮动格式气泡工具栏纯逻辑与动作定义。
 * 不依赖 DOM，可直接由 node:test 单元测试。
 */
import type { TextEditPlan } from './markdownCommands.ts';

export type BubbleActionKind = 'wrap' | 'link';

export interface Cm6BubbleAction {
  id: string;
  label: string;
  title: string;
  kind: BubbleActionKind;
  marker?: string;
}

export const CM6_BUBBLE_ACTIONS: readonly Cm6BubbleAction[] = [
  { id: 'bold', label: 'B', title: '粗体 (Ctrl/Cmd+B)', kind: 'wrap', marker: '**' },
  { id: 'italic', label: 'I', title: '斜体 (Ctrl/Cmd+I)', kind: 'wrap', marker: '*' },
  { id: 'highlight', label: 'H', title: '高亮 (Ctrl/Cmd+Shift+H)', kind: 'wrap', marker: '==' },
  { id: 'strike', label: 'S', title: '删除线 (Ctrl/Cmd+Shift+X)', kind: 'wrap', marker: '~~' },
  { id: 'code', label: '</>', title: '行内代码 (Ctrl/Cmd+E)', kind: 'wrap', marker: '`' },
  { id: 'math', label: '$', title: '行内公式 ($...$)', kind: 'wrap', marker: '$' },
  { id: 'link', label: '链接', title: '包裹为 Markdown 链接', kind: 'link' },
];

/** 仅在非只读、单行非空短选区（1–300 字符）时展示浮动气泡，避免大段选区遮挡视线。 */
export function shouldShowSelectionBubble(
  from: number,
  to: number,
  docText: string,
  readOnly: boolean,
): boolean {
  if (readOnly) return false;
  if (from >= to) return false;
  const len = to - from;
  if (len <= 0 || len > 300) return false;
  const slice = docText.slice(from, to);
  if (slice.includes('\n') || !slice.trim()) return false;
  return true;
}

/** 将选中文本包裹为 `[selected](https://)`，并自动选中 `https://` 方便直接键入地址。 */
export function computeLinkWrapEdit(
  docText: string,
  from: number,
  to: number,
): TextEditPlan {
  const safeFrom = Math.max(0, Math.min(from, docText.length));
  const safeTo = Math.max(safeFrom, Math.min(to, docText.length));
  const selected = docText.slice(safeFrom, safeTo);
  const placeholderUrl = 'https://';
  const insert = `[${selected}](${placeholderUrl})`;
  const urlStart = safeFrom + selected.length + 3; // `[` + selected + `](`
  return {
    from: safeFrom,
    to: safeTo,
    insert,
    selectionFrom: urlStart,
    selectionTo: urlStart + placeholderUrl.length,
  };
}
