/**
 * cm6SlashMenuPreview — 斜杠命令菜单的图标与「效果预览」DOM 构建器。
 *
 * 只负责把命令元数据渲染为静态示例（不读取编辑器状态），所有内容均来自
 * cm6SlashCommands 的受控常量，因此不使用用户输入拼接 HTML。
 */
import katex from 'katex';
import 'katex/dist/katex.min.css';
import type { Cm6SlashPreview, Cm6SlashPreviewKind } from './cm6SlashCommands';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS: Record<string, string> = {
  'bullet-list':
    '<circle cx="3" cy="4" r="1" fill="currentColor" stroke="none"/><circle cx="3" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="3" cy="12" r="1" fill="currentColor" stroke="none"/><path d="M6.2 4h7M6.2 8h7M6.2 12h7"/>',
  'ordered-list':
    '<text x="1" y="5.4" font-size="5.2" font-weight="600" fill="currentColor" stroke="none">1</text><text x="1" y="13.2" font-size="5.2" font-weight="600" fill="currentColor" stroke="none">2</text><path d="M6.2 4h7M6.2 8h7M6.2 12h7"/>',
  todo: '<rect x="2.6" y="2.6" width="10.8" height="10.8" rx="3"/><path d="M5.2 8.2l1.9 1.9 3.7-4"/>',
  quote: '<path d="M4 3.6v8.8M7 5h6.2M7 8h6.2M7 11h4.2"/>',
  code: '<path d="M5.4 5L2.4 8l3 3M10.6 5l3 3-3 3M9 3.6l-2 8.8"/>',
  table:
    '<rect x="2.4" y="3" width="11.2" height="10" rx="2"/><path d="M2.4 6.4h11.2M2.4 9.7h11.2M6.4 6.4V13"/>',
  hr: '<circle cx="2.2" cy="8" r="0.8" fill="currentColor" stroke="none"/><path d="M4.6 8h6.8"/><circle cx="13.8" cy="8" r="0.8" fill="currentColor" stroke="none"/>',
  note: '<circle cx="8" cy="8" r="6"/><path d="M8 7.4v3.3"/><circle cx="8" cy="5.2" r="0.65" fill="currentColor" stroke="none"/>',
  tip: '<path d="M6 11.3h4M6.7 13.4h2.6M8 2.5a4.3 4.3 0 0 0-2.7 7.6c.4.3.6.7.6 1.2h4.2c0-.5.2-.9.6-1.2A4.3 4.3 0 0 0 8 2.5z"/>',
  warning:
    '<path d="M8 2.5l5.7 10a1 1 0 0 1-.9 1.5H3.2a1 1 0 0 1-.9-1.5l5.7-10z"/><path d="M8 6.1v3.3"/><circle cx="8" cy="11.6" r="0.65" fill="currentColor" stroke="none"/>',
  danger:
    '<path d="M5.7 2.4h4.6l3.3 3.3v4.6l-3.3 3.3H5.7l-3.3-3.3V5.7l3.3-3.3z"/><path d="M8 4.9v3.7"/><circle cx="8" cy="11.3" r="0.65" fill="currentColor" stroke="none"/>',
  image:
    '<rect x="2.4" y="3" width="11.2" height="10" rx="2"/><circle cx="5.8" cy="6.2" r="1.1"/><path d="M3 11.2l3-2.9 2.2 2 1.8-1.5 3 2.6"/>',
  wikilink:
    '<path d="M6.6 9.4a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1.1 1.1M9.4 6.6a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l1.1-1.1"/>',
  embed:
    '<rect x="2.4" y="3" width="11.2" height="10" rx="2"/><path d="M5 6h6M5 8.4h4.4M5 10.8h3"/>',
  mermaid:
    '<circle cx="3.4" cy="4" r="1.7"/><circle cx="12.6" cy="4" r="1.7"/><circle cx="8" cy="12.2" r="1.7"/><path d="M5.1 4h5.8M4.3 5.5l2.9 5M11.7 5.5l-2.9 5"/>',
  toc: '<path d="M3 3.8h10M5.4 8h7.6M7.6 12.2h5.4"/><circle cx="3" cy="8" r="0.7" fill="currentColor" stroke="none"/><circle cx="5.6" cy="12.2" r="0.7" fill="currentColor" stroke="none"/>',
  date: '<rect x="2.4" y="3.4" width="11.2" height="10.2" rx="2"/><path d="M2.4 6.8h11.2M5.6 2.2v2.4M10.4 2.2v2.4"/>',
  search: '<circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2l3.3 3.3"/>',
  sparkle:
    '<path d="M8 2l1.4 4.6L14 8l-4.6 1.4L8 14l-1.4-4.6L2 8l4.6-1.4L8 2z" fill="currentColor" stroke="none"/>',
};

const GLYPH_ICONS: Record<string, string> = {
  h1: 'H1',
  h2: 'H2',
  h3: 'H3',
  h4: 'H4',
  math: '∑',
};

function createSvg(doc: Document, inner: string, viewBox = '0 0 16 16'): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = inner;
  return svg;
}

/** 创建命令图标（内置线性 SVG 或标题字符 H1–H4）。 */
export function createSlashIconElement(name: string, doc: Document = document): Element {
  const glyph = GLYPH_ICONS[name];
  if (glyph) {
    const span = doc.createElement('span');
    span.className = name === 'math' ? 'cm6-slash-glyph cm6-slash-glyph--math' : 'cm6-slash-glyph';
    span.textContent = glyph;
    return span;
  }
  const paths = ICON_PATHS[name];
  if (!paths) {
    const fallback = doc.createElement('span');
    fallback.className = 'cm6-slash-glyph';
    fallback.textContent = '·';
    return fallback;
  }
  return createSvg(doc, paths);
}

/** 创建独立的工具栏/头部图标 SVG（如 sparkle、search）。 */
export function createSlashUiIcon(name: 'sparkle' | 'search', doc: Document = document): SVGSVGElement {
  return createSvg(doc, ICON_PATHS[name]);
}

const CALLOUT_TONE: Record<string, 'accent' | 'green' | 'amber' | 'red'> = {
  note: 'accent',
  tip: 'green',
  warning: 'amber',
  danger: 'red',
};

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatDate(now: Date): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const CODE_TOKEN_RE =
  /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b(?:const|let|var|function|return|import|from|export|if|else|for|while|new|type|interface)\b|\b(?:true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b)/g;

const CODE_KEYWORD_RE = /^(?:const|let|var|function|return|import|from|export|if|else|for|while|new|type|interface|true|false|null|undefined)$/;

function appendCodeTokens(parent: HTMLElement, doc: Document, code: string): void {
  let cursor = 0;
  let match: RegExpExecArray | null;
  CODE_TOKEN_RE.lastIndex = 0;
  while ((match = CODE_TOKEN_RE.exec(code)) !== null) {
    if (match.index > cursor) parent.append(doc.createTextNode(code.slice(cursor, match.index)));
    const token = match[0];
    const cls = /^["'`]/.test(token)
      ? 'tok-string'
      : /^\d/.test(token)
        ? 'tok-number'
        : CODE_KEYWORD_RE.test(token)
          ? 'tok-keyword'
          : '';
    if (cls) parent.append(el(doc, 'span', cls, token));
    else parent.append(doc.createTextNode(token));
    cursor = match.index + token.length;
  }
  if (cursor < code.length) parent.append(doc.createTextNode(code.slice(cursor)));
}

function buildHeading(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-heading');
  wrap.dataset.level = String(preview.level ?? 1);
  wrap.append(el(doc, 'span', 'specimen-heading-text', preview.sample ?? '标题'));
  return wrap;
}

function buildList(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', `specimen specimen-list${preview.ordered ? ' is-ordered' : ''}`);
  (preview.lines ?? []).forEach((line, index) => {
    const row = el(doc, 'div', 'specimen-list-row');
    row.append(el(doc, 'span', 'specimen-list-marker', preview.ordered ? `${index + 1}.` : '•'));
    row.append(el(doc, 'span', 'specimen-list-text', line));
    wrap.append(row);
  });
  return wrap;
}

function buildTodo(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-todo');
  (preview.lines ?? []).forEach((line, index) => {
    const done = Boolean(preview.checked?.[index]);
    const row = el(doc, 'div', `specimen-todo-row${done ? ' is-done' : ''}`);
    const box = el(doc, 'span', 'specimen-checkbox');
    if (done) {
      const check = createSvg(doc, '<path d="M3.4 8.4l3 3 6.2-6.8"/>', '0 0 16 16');
      check.classList.add('specimen-checkbox-check');
      box.append(check);
    }
    row.append(box, el(doc, 'span', 'specimen-todo-text', line));
    wrap.append(row);
  });
  return wrap;
}

function buildQuote(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-quote');
  const lines = preview.lines ?? [];
  if (lines[0]) wrap.append(el(doc, 'p', 'specimen-quote-main', lines[0]));
  for (const source of lines.slice(1)) wrap.append(el(doc, 'span', 'specimen-quote-source', source));
  return wrap;
}

function buildCode(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-code');
  const bar = el(doc, 'div', 'specimen-code-bar');
  const dots = el(doc, 'span', 'specimen-code-dots');
  for (let i = 0; i < 3; i += 1) dots.append(el(doc, 'span', 'specimen-code-dot'));
  bar.append(dots, el(doc, 'span', 'specimen-code-lang', preview.lang ?? 'text'));
  const body = el(doc, 'pre', 'specimen-code-body');
  const code = el(doc, 'code');
  appendCodeTokens(code, doc, preview.code ?? '');
  body.append(code);
  wrap.append(bar, body);
  return wrap;
}

function buildTable(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-table-wrap');
  const table = el(doc, 'table', 'specimen-table');
  const rows = preview.rows ?? [];
  if (rows.length) {
    const thead = el(doc, 'thead');
    const headRow = el(doc, 'tr');
    for (const cell of rows[0]) headRow.append(el(doc, 'th', undefined, cell));
    thead.append(headRow);
    table.append(thead);
    if (rows.length > 1) {
      const tbody = el(doc, 'tbody');
      for (const rowData of rows.slice(1)) {
        const row = el(doc, 'tr');
        for (const cell of rowData) row.append(el(doc, 'td', undefined, cell));
        tbody.append(row);
      }
      table.append(tbody);
    }
  }
  wrap.append(table);
  return wrap;
}

function buildMath(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-math');
  try {
    wrap.innerHTML = katex.renderToString(preview.sample ?? '', {
      displayMode: true,
      throwOnError: false,
      output: 'html',
    });
  } catch {
    wrap.textContent = preview.sample ?? '';
  }
  return wrap;
}

function buildHr(doc: Document): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-hr');
  wrap.append(el(doc, 'span', 'specimen-hr-line'), el(doc, 'span', 'specimen-hr-diamond'), el(doc, 'span', 'specimen-hr-line'));
  return wrap;
}

function buildCallout(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const toneKey = preview.tone ?? 'note';
  const wrap = el(doc, 'div', 'specimen specimen-callout');
  wrap.dataset.tone = CALLOUT_TONE[toneKey] ?? 'accent';
  const head = el(doc, 'div', 'specimen-callout-head');
  const iconWrap = el(doc, 'span', 'specimen-callout-icon');
  iconWrap.append(createSlashIconElement(toneKey, doc));
  head.append(iconWrap, el(doc, 'span', 'specimen-callout-title', preview.sample ?? '提示标题'));
  wrap.append(head);
  for (const line of preview.lines ?? []) wrap.append(el(doc, 'p', 'specimen-callout-body', line));
  return wrap;
}

const MERMAID_SPECIMEN = `
<svg viewBox="0 0 248 64" role="presentation" aria-hidden="true">
  <path class="flow-arrow" d="M72 32h18 M86 27l5 5-5 5"/>
  <path class="flow-arrow" d="M160 32h18 M174 27l5 5-5 5"/>
  <g class="flow-node"><rect x="4" y="18" width="68" height="28" rx="8"/><text x="38" y="35.5">开始</text></g>
  <g class="flow-node is-accent"><rect x="94" y="18" width="66" height="28" rx="8"/><text x="127" y="35.5">处理</text></g>
  <g class="flow-node"><rect x="182" y="18" width="62" height="28" rx="8"/><text x="213" y="35.5">完成</text></g>
</svg>`;

function buildMermaid(doc: Document): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-mermaid');
  wrap.dataset.tone = 'green';
  wrap.innerHTML = MERMAID_SPECIMEN;
  return wrap;
}

const IMAGE_SPECIMEN = `
<svg viewBox="0 0 220 104" preserveAspectRatio="xMidYMid slice" role="presentation" aria-hidden="true">
  <circle cx="164" cy="30" r="13" fill="currentColor" opacity=".32"/>
  <path d="M0 104 L62 44 L104 82 L138 54 L220 104 Z" fill="currentColor" opacity=".2"/>
  <path d="M0 104 L44 70 L86 104 Z" fill="currentColor" opacity=".34"/>
</svg>`;

function buildImage(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-image');
  wrap.dataset.tone = 'teal';
  const frame = el(doc, 'div', 'specimen-image-frame');
  frame.innerHTML = IMAGE_SPECIMEN;
  const caption = el(doc, 'div', 'specimen-image-caption');
  const icon = el(doc, 'span', 'specimen-image-icon');
  icon.append(createSlashIconElement('image', doc));
  caption.append(icon, el(doc, 'span', 'specimen-image-alt', preview.sample ?? '图片描述'), el(doc, 'span', 'specimen-image-url', '图片地址'));
  wrap.append(frame, caption);
  return wrap;
}

function buildWikilink(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-wikilink');
  wrap.dataset.tone = 'accent';
  const pill = el(doc, 'div', 'specimen-wikilink-pill');
  pill.append(createSlashIconElement('wikilink', doc), el(doc, 'span', undefined, preview.sample ?? '笔记'));
  wrap.append(pill);
  for (const hint of preview.lines ?? []) wrap.append(el(doc, 'span', 'specimen-wikilink-hint', hint));
  return wrap;
}

function buildEmbed(doc: Document, preview: Cm6SlashPreview): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-embed');
  wrap.dataset.tone = 'violet';
  const head = el(doc, 'div', 'specimen-embed-head');
  head.append(createSlashIconElement('embed', doc), el(doc, 'span', 'specimen-embed-title', preview.sample ?? '笔记'));
  wrap.append(head);
  const lines = el(doc, 'div', 'specimen-embed-lines');
  lines.append(el(doc, 'span', 'specimen-embed-line'), el(doc, 'span', 'specimen-embed-line is-short'));
  wrap.append(lines);
  for (const hint of preview.lines ?? []) wrap.append(el(doc, 'span', 'specimen-embed-hint', hint));
  return wrap;
}

const TOC_SPECIMEN = [
  { depth: 0, num: '1', text: '引言' },
  { depth: 1, num: '1.1', text: '背景' },
  { depth: 1, num: '1.2', text: '目标' },
];

function buildToc(doc: Document): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-toc');
  wrap.dataset.tone = 'neutral';
  for (const item of TOC_SPECIMEN) {
    const row = el(doc, 'div', 'specimen-toc-row');
    row.style.paddingLeft = `${item.depth * 14}px`;
    row.append(el(doc, 'span', 'specimen-toc-dot'), el(doc, 'span', 'specimen-toc-num', item.num), el(doc, 'span', 'specimen-toc-text', item.text));
    wrap.append(row);
  }
  return wrap;
}

function buildDate(doc: Document): HTMLElement {
  const wrap = el(doc, 'div', 'specimen specimen-date');
  wrap.dataset.tone = 'amber';
  const main = el(doc, 'div', 'specimen-date-main');
  main.append(createSlashIconElement('date', doc), el(doc, 'span', 'specimen-date-value', formatDate(new Date())));
  wrap.append(main, el(doc, 'span', 'specimen-date-hint', '今日日期 · 回车即可插入'));
  return wrap;
}

/** 根据预览规格构建示例 DOM（stage 内部内容）。 */
export function buildSlashPreviewElement(preview: Cm6SlashPreview, doc: Document = document): HTMLElement {
  const builders: Record<Cm6SlashPreviewKind, () => HTMLElement> = {
    heading: () => buildHeading(doc, preview),
    list: () => buildList(doc, preview),
    todo: () => buildTodo(doc, preview),
    quote: () => buildQuote(doc, preview),
    code: () => buildCode(doc, preview),
    table: () => buildTable(doc, preview),
    math: () => buildMath(doc, preview),
    hr: () => buildHr(doc),
    callout: () => buildCallout(doc, preview),
    mermaid: () => buildMermaid(doc),
    image: () => buildImage(doc, preview),
    wikilink: () => buildWikilink(doc, preview),
    embed: () => buildEmbed(doc, preview),
    toc: () => buildToc(doc),
    date: () => buildDate(doc),
  };
  const builder = builders[preview.kind];
  return builder ? builder() : buildHeading(doc, preview);
}
