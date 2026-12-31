/**
 * cm6ListEditing — CodeMirror 6 列表续写 / 退出纯逻辑。
 *
 * 回车行为（与主流块编辑器一致）：
 * - 无序 / 任务 / 引用：自动在新行续写同样的前缀；
 * - 有序列表：自动把序号 +1，并保留 `.` / `)` 分隔符；
 * - 空前缀项（列表项里没有内容）：回车清除前缀，退出列表。
 *
 * 所有函数只依赖传入的行文本，方便单元测试；实际 dispatch 由 cm6ListEnterExtension 完成。
 */

export type Cm6ListLineKind = 'ul' | 'ol' | 'todo' | 'quote';

export interface Cm6ListLineInfo {
  kind: Cm6ListLineKind;
  /** 行首缩进（空格 / Tab） */
  indent: string;
  /** 原始标记，如 `-`、`1.`、`>` */
  marker: string;
  /** 有序列表序号（0-indexed 原文数字） */
  orderedNumber?: number;
  /** 有序列表分隔符 `.` 或 `)` */
  delimiter?: '.' | ')';
  /** 任务清单左括号内的状态字符（' ' / 'x' / 'X'） */
  checkedChar?: string;
  /** 该行属于列表前缀部分的结束位置（即正文起点，相对行首） */
  contentStart: number;
}

const LIST_LINE_RE = /^([ \t]*)(?:([-*+])|(\d+)([.)])|(>))(?:[ \t]+)([\s\S]*)$/;

/** 解析一行是否为列表 / 引用前缀；不是则返回 null。 */
export function parseListLine(lineText: string): Cm6ListLineInfo | null {
  const match = LIST_LINE_RE.exec(lineText);
  if (!match) return null;
  const [full, indent, bullet, order, delimiter, quote, rest] = match;
  const markerEnd = (full.length - rest.length);
  if (bullet) {
    const taskMatch = /^\[([ xX])\][ \t]+/.exec(rest);
    if (taskMatch) {
      return {
        kind: 'todo',
        indent,
        marker: bullet,
        checkedChar: taskMatch[1],
        contentStart: markerEnd + taskMatch[0].length,
      };
    }
    return { kind: 'ul', indent, marker: bullet, contentStart: markerEnd };
  }
  if (order) {
    return {
      kind: 'ol',
      indent,
      marker: `${order}${delimiter}`,
      orderedNumber: Number.parseInt(order, 10),
      delimiter: delimiter === ')' ? ')' : '.',
      contentStart: markerEnd,
    };
  }
  if (quote) {
    return { kind: 'quote', indent, marker: '>', contentStart: markerEnd };
  }
  return null;
}

export interface Cm6ListContinuation {
  kind: 'continue' | 'exit';
  /** 相对行首的替换区间（无换行，单行内） */
  from: number;
  to: number;
  insert: string;
  /** 应用后相对行首的新光标位置 */
  caret: number;
}

/**
 * 计算在一行内按回车时的列表续写结果。
 * 返回 null 表示不介入（光标在列表前缀内、行内无列表前缀等），交由默认回车处理。
 */
export function resolveListEnter(lineText: string, cursorInLine: number): Cm6ListContinuation | null {
  const info = parseListLine(lineText);
  if (!info) return null;
  if (cursorInLine < info.contentStart) return null;
  const content = lineText.slice(info.contentStart);
  if (!content.trim()) {
    // 空前缀项：清除整行前缀退出列表
    return { kind: 'exit', from: 0, to: info.contentStart, insert: '', caret: 0 };
  }
  const nextMarker = info.kind === 'ol'
    ? `${(info.orderedNumber ?? 1) + 1}${info.delimiter ?? '.'}`
    : info.marker;
  const prefix = info.kind === 'todo'
    ? `${info.indent}${nextMarker} [ ] `
    : `${info.indent}${nextMarker} `;
  const insert = `\n${prefix}`;
  return {
    kind: 'continue',
    from: cursorInLine,
    to: cursorInLine,
    insert,
    caret: cursorInLine + insert.length,
  };
}
