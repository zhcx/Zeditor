/**
 * domPatch — 预览区顶层块增量 DOM 补丁器（零外部依赖）。
 *
 * 解决痛点：传统 `container.innerHTML = nextHtml` 每次按键都会销毁整篇 DOM，
 * 导致未改动的 Mermaid 图表、Markmap 脑图、已加载图片闪烁重绘，以及展开中的
 * Callout / Frontmatter `<details>` 被意外收起。
 *
 * 本模块通过比对每个顶层块的“增强前原始 HTML 指纹”，仅替换真正变动的中间区间，
 * 返回需要重新执行 enhanceRenderedMarkdown 的变更元素列表。
 */

export interface PatchWindow {
  /** 头部未变动块数 */
  prefix: number;
  /** 尾部未变动块数 */
  suffix: number;
  /** 需要移除的旧块区间 [prefix, prevLen - suffix) */
  removeStart: number;
  removeEnd: number;
  /** 需要插入的新块区间 [prefix, nextLen - suffix) */
  insertStart: number;
  insertEnd: number;
  /** 是否完全无变更 */
  noChange: boolean;
}

/** 计算新旧顶层块指纹序列的最小替换窗口（纯函数，可直接单测）。 */
export function planBlockPatches(
  prevKeys: readonly string[],
  nextKeys: readonly string[],
): PatchWindow {
  const prevLen = prevKeys.length;
  const nextLen = nextKeys.length;
  const minLen = Math.min(prevLen, nextLen);

  let prefix = 0;
  while (prefix < minLen && prevKeys[prefix] === nextKeys[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix
    && prevKeys[prevLen - 1 - suffix] === nextKeys[nextLen - 1 - suffix]
  ) {
    suffix += 1;
  }

  const removeStart = prefix;
  const removeEnd = prevLen - suffix;
  const insertStart = prefix;
  const insertEnd = nextLen - suffix;
  const noChange = removeStart === removeEnd && insertStart === insertEnd;

  return { prefix, suffix, removeStart, removeEnd, insertStart, insertEnd, noChange };
}

const BLOCK_KEY_SYMBOL = '__zeditorRawHtml';

type TrackedElement = Element & { [BLOCK_KEY_SYMBOL]?: string };

/**
 * 将净化后的 HTML 增量同步到预览容器。
 * - 若强制全量刷新（如切换主题或首次渲染）或结构差异过大（超过 60% 块变动），走全量替换；
 * - 否则仅替换发生变化的块，保留未变动块的 DOM 状态（Mermaid/Markmap/图片/details 展开态）。
 */
export function patchPreviewContainer(
  container: HTMLElement,
  sanitizedHtml: string,
  forceFullReplace = false,
): { fullReplaced: boolean; changedElements: Element[] } {
  const template = container.ownerDocument.createElement('template');
  template.innerHTML = sanitizedHtml;
  const nextNodes = Array.from(template.content.children);
  const nextKeys = nextNodes.map((el) => el.outerHTML);

  const prevNodes = Array.from(container.children) as TrackedElement[];
  const canIncremental = !forceFullReplace
    && prevNodes.length > 0
    && nextNodes.length > 0
    && prevNodes.every((node) => typeof node[BLOCK_KEY_SYMBOL] === 'string');

  if (!canIncremental) {
    nextNodes.forEach((el, idx) => {
      (el as TrackedElement)[BLOCK_KEY_SYMBOL] = nextKeys[idx];
    });
    container.replaceChildren(...nextNodes);
    return { fullReplaced: true, changedElements: nextNodes };
  }

  const prevKeys = prevNodes.map((node) => node[BLOCK_KEY_SYMBOL] ?? '');
  const plan = planBlockPatches(prevKeys, nextKeys);

  if (plan.noChange) {
    return { fullReplaced: false, changedElements: [] };
  }

  // 若变更比例过高，直接整批替换避免多余节点搬运
  const removedCount = plan.removeEnd - plan.removeStart;
  const insertedCount = plan.insertEnd - plan.insertStart;
  if (removedCount + insertedCount > Math.max(prevKeys.length, nextKeys.length) * 1.2) {
    nextNodes.forEach((el, idx) => {
      (el as TrackedElement)[BLOCK_KEY_SYMBOL] = nextKeys[idx];
    });
    container.replaceChildren(...nextNodes);
    return { fullReplaced: true, changedElements: nextNodes };
  }

  const anchor = prevNodes[plan.removeEnd] ?? null;
  for (let i = plan.removeStart; i < plan.removeEnd; i += 1) {
    prevNodes[i].remove();
  }

  const inserted: Element[] = [];
  const fragment = container.ownerDocument.createDocumentFragment();
  for (let i = plan.insertStart; i < plan.insertEnd; i += 1) {
    const el = nextNodes[i];
    (el as TrackedElement)[BLOCK_KEY_SYMBOL] = nextKeys[i];
    fragment.appendChild(el);
    inserted.push(el);
  }
  container.insertBefore(fragment, anchor);

  return { fullReplaced: false, changedElements: inserted };
}
