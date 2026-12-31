/**
 * markdownCommands — CM6 统一内核的 Markdown 行内快捷包裹/解包与智能 URL 粘贴纯函数。
 * 不依赖 DOM，可直接由 node:test 完整覆盖。
 */

export interface TextEditPlan {
  from: number;
  to: number;
  insert: string;
  selectionFrom: number;
  selectionTo: number;
}

/**
 * 对当前选区或光标执行对称标记包裹/解包（如 `**`、`*`、`==`、`~~`、`` ` ``）。
 * - 若选区内外已被同一 `marker` 包裹，自动执行解包；
 * - 若选区为空，插入 `marker + marker` 并将光标置中。
 */
export function computeInlineWrapEdit(
  docText: string,
  from: number,
  to: number,
  marker: string,
): TextEditPlan {
  const mLen = marker.length;
  const safeFrom = Math.max(0, Math.min(from, docText.length));
  const safeTo = Math.max(safeFrom, Math.min(to, docText.length));

  if (safeFrom === safeTo) {
    // 若光标正好夹在空 marker 中间（如 `**|**`），再次触发则撤销该空标记
    if (
      safeFrom >= mLen
      && docText.slice(safeFrom - mLen, safeFrom) === marker
      && docText.slice(safeFrom, safeFrom + mLen) === marker
    ) {
      return {
        from: safeFrom - mLen,
        to: safeFrom + mLen,
        insert: '',
        selectionFrom: safeFrom - mLen,
        selectionTo: safeFrom - mLen,
      };
    }
    return {
      from: safeFrom,
      to: safeTo,
      insert: `${marker}${marker}`,
      selectionFrom: safeFrom + mLen,
      selectionTo: safeFrom + mLen,
    };
  }

  const selected = docText.slice(safeFrom, safeTo);

  // 情况 A：外侧紧邻已有相同 marker → 解包
  if (
    safeFrom >= mLen
    && docText.slice(safeFrom - mLen, safeFrom) === marker
    && docText.slice(safeTo, safeTo + mLen) === marker
  ) {
    return {
      from: safeFrom - mLen,
      to: safeTo + mLen,
      insert: selected,
      selectionFrom: safeFrom - mLen,
      selectionTo: safeFrom - mLen + selected.length,
    };
  }

  // 情况 B：选区本身起止已包含 marker → 解包
  if (selected.length >= mLen * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    const inner = selected.slice(mLen, selected.length - mLen);
    return {
      from: safeFrom,
      to: safeTo,
      insert: inner,
      selectionFrom: safeFrom,
      selectionTo: safeFrom + inner.length,
    };
  }

  // 情况 C：正常包裹
  return {
    from: safeFrom,
    to: safeTo,
    insert: `${marker}${selected}${marker}`,
    selectionFrom: safeFrom + mLen,
    selectionTo: safeFrom + mLen + selected.length,
  };
}

const HTTP_URL_RE = /^https?:\/\/[^\s<>()]+$/i;

/**
 * 智能 URL 粘贴：当用户选中了一段普通文字且粘贴板内容为合法 http(s) URL 时，
 * 自动包裹为 Markdown 链接 `[选中文本](URL)`；否则返回 `null` 交由默认粘贴处理。
 */
export function computeSmartUrlPasteEdit(
  docText: string,
  from: number,
  to: number,
  pastedText: string,
): TextEditPlan | null {
  if (from >= to) return null;
  return computeSmartUrlPasteEditForSelection(docText.slice(from, to), from, to, pastedText);
}

/**
 * 与 `computeSmartUrlPasteEdit` 等价，但直接接收已选中的文本，
 * 避免在长文档中为一次粘贴复制整篇文档字符串。
 */
export function computeSmartUrlPasteEditForSelection(
  selected: string,
  from: number,
  to: number,
  pastedText: string,
): TextEditPlan | null {
  if (from >= to) return null;
  const url = pastedText.trim();
  if (!HTTP_URL_RE.test(url)) return null;

  if (!selected.trim() || selected.includes('\n') || HTTP_URL_RE.test(selected.trim())) {
    return null;
  }

  const insert = `[${selected}](${url})`;
  return {
    from,
    to,
    insert,
    selectionFrom: from + 1,
    selectionTo: from + 1 + selected.length,
  };
}
