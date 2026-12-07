/**
 * 表格复制/导出序列化（阶段 3 P0-7 复制导出）。
 *
 * 把已解析的表格正文行（rows[0] 为表头）序列化为 TSV（粘贴进 Excel/表格软件）
 * 或 HTML（富文本/网页粘贴）。纯函数、不依赖 DOM，可直接用 node --test 验证。
 *
 * 与既有链路的分工：
 * - 整篇文档 HTML/PDF 导出走 exportTemplates.ts + export_image（Rust），不在本模块；
 * - 预览区富文本复制走 richTextCopy.ts（基于渲染后的 DOM）；
 * - 本模块只负责「表格源码 → TSV/HTML 片段」，供编辑器表格菜单/剪贴板接线使用。
 */

/** 转义 HTML 特殊字符，防止表格内容破坏结构或注入标签。 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 序列化为 TSV：单元格以制表符分隔、行以换行分隔；
 * 单元格内的制表符/换行替换为空格并去首尾空白，避免破坏行列结构。
 */
export function tableToTSV(rows: string[][]): string {
  return rows
    .map((row) => row.map((cell) => cell.replace(/[\t\r\n]+/g, ' ').trim()).join('\t'))
    .join('\n');
}

export interface TableHtmlOptions {
  /** 首行是否作表头（用 <thead><th> 渲染）。默认 true。 */
  header?: boolean;
  /** <table> 的内联样式；传空串可去掉 style 属性。默认 'border-collapse:collapse'。 */
  style?: string;
}

/** 序列化为 HTML <table>：首行默认 <thead><th>，其余 <tbody><td>，内容经 HTML 转义。 */
export function tableToHTML(rows: string[][], options: TableHtmlOptions = {}): string {
  const { header = true, style = 'border-collapse:collapse' } = options;
  if (rows.length === 0) return '';

  const renderCell = (tag: 'th' | 'td', cell: string): string => `<${tag}>${escapeHtml(cell)}</${tag}>`;
  const headRow = header ? rows[0] : null;
  const bodyRows = header ? rows.slice(1) : rows;
  const parts: string[] = [style ? `<table style="${escapeHtml(style)}">` : '<table>'];

  if (headRow) {
    parts.push('<thead><tr>');
    headRow.forEach((cell) => parts.push(renderCell('th', cell)));
    parts.push('</tr></thead>');
  }
  if (bodyRows.length > 0) {
    parts.push('<tbody>');
    bodyRows.forEach((row) => {
      parts.push('<tr>');
      row.forEach((cell) => parts.push(renderCell('td', cell)));
      parts.push('</tr>');
    });
    parts.push('</tbody>');
  }
  parts.push('</table>');
  return parts.join('');
}