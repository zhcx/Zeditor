import { getThemeById, resolveEffectiveVars } from '../../themes/index.ts';

export type ExportTemplateId = 'wechat' | 'academic' | 'official' | 'technical' | 'slides' | 'xiaohongshu' | 'a4' | 'github' | 'custom';

export interface ExportTemplate {
  id: ExportTemplateId;
  label: string;
  font: string;
  margin: number;
  lineHeight: number;
  codeTheme: 'dark' | 'light';
  mermaidTheme: 'default' | 'neutral' | 'dark';
  titleNumbering: boolean;
  toc: boolean;
  cover: boolean;
  headerFooter: boolean;
  watermark: string;
  customCss: string;
}

export const EXPORT_TEMPLATES: ExportTemplate[] = [
  { id: 'wechat', label: '公众号文章', font: 'Microsoft YaHei, sans-serif', margin: 22, lineHeight: 1.9, codeTheme: 'dark', mermaidTheme: 'default', titleNumbering: false, toc: false, cover: true, headerFooter: false, watermark: '', customCss: '' },
  { id: 'academic', label: '学术论文', font: 'SimSun, serif', margin: 25, lineHeight: 1.75, codeTheme: 'light', mermaidTheme: 'neutral', titleNumbering: true, toc: true, cover: true, headerFooter: true, watermark: '', customCss: '' },
  { id: 'official', label: '公文排版', font: 'FangSong, STFangsong, serif', margin: 28, lineHeight: 1.8, codeTheme: 'light', mermaidTheme: 'neutral', titleNumbering: true, toc: false, cover: false, headerFooter: true, watermark: '', customCss: '' },
  { id: 'technical', label: '技术文档', font: 'Inter, Microsoft YaHei, sans-serif', margin: 20, lineHeight: 1.65, codeTheme: 'dark', mermaidTheme: 'dark', titleNumbering: true, toc: true, cover: false, headerFooter: true, watermark: '', customCss: '' },
  { id: 'slides', label: '演示长图', font: 'Microsoft YaHei, sans-serif', margin: 16, lineHeight: 1.55, codeTheme: 'dark', mermaidTheme: 'dark', titleNumbering: false, toc: false, cover: true, headerFooter: false, watermark: '', customCss: '' },
  { id: 'xiaohongshu', label: '小红书长图', font: 'Microsoft YaHei, sans-serif', margin: 18, lineHeight: 1.75, codeTheme: 'dark', mermaidTheme: 'default', titleNumbering: false, toc: false, cover: true, headerFooter: false, watermark: '', customCss: '' },
  { id: 'a4', label: 'A4 打印', font: 'SimSun, serif', margin: 20, lineHeight: 1.7, codeTheme: 'light', mermaidTheme: 'neutral', titleNumbering: true, toc: true, cover: false, headerFooter: true, watermark: '', customCss: '' },
  { id: 'github', label: 'GitHub README', font: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif', margin: 18, lineHeight: 1.55, codeTheme: 'dark', mermaidTheme: 'default', titleNumbering: false, toc: false, cover: false, headerFooter: false, watermark: '', customCss: '' },
  { id: 'custom', label: '自定义 CSS', font: 'Microsoft YaHei, sans-serif', margin: 20, lineHeight: 1.7, codeTheme: 'dark', mermaidTheme: 'default', titleNumbering: false, toc: false, cover: false, headerFooter: false, watermark: '', customCss: '' },
];

export const getExportTemplate = (id: ExportTemplateId): ExportTemplate => ({ ...(EXPORT_TEMPLATES.find((template) => template.id === id) || EXPORT_TEMPLATES[0]) });
export const loadExportTemplate = () => { try { return getExportTemplate((localStorage.getItem('zeditor.export-template') || localStorage.getItem('markitdown.export-template') || 'wechat') as ExportTemplateId); } catch { return getExportTemplate('wechat'); } };
export const saveExportTemplate = (template: ExportTemplate) => {
  try {
    localStorage.setItem('zeditor.export-template', template.id);
  } catch {
    // 隐私模式或存储受限时静默降级，不阻断导出流程。
  }
};

const escapeHtmlText = (value: string) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const safeStyleText = (value: string) => value.replace(/</g, '\\3C ');

// 字体栈只允许合法 CSS font-family 字符，阻断 `</style>` / `;` / `{` / `}` 注入。
const safeFontFamily = (value: string) => value.replace(/[<>{};\\\r\n]/g, '').trim() || 'sans-serif';

// 由主题语义 token（含用户 theme_overrides 及派生重算）生成导出 CSS 片段。
// 追加在模板 CSS 之后，同特异性规则覆盖模板硬编码色。未知主题返回 null。
export function buildThemeExportCss(themeId: string, overrides?: Record<string, string>): string | null {
  const theme = getThemeById(themeId);
  if (!theme) return null;
  const v = resolveEffectiveVars(theme, overrides);
  const bg = v['bg-document'] ?? v['bg-color'] ?? (theme.mode === 'dark' ? '#14171c' : '#ffffff');
  const text = v['text-color'] ?? '#24292f';
  const textSecondary = v['text-secondary'] ?? text;
  const accent = v['accent-color'] ?? '#356ae6';
  const link = v['md-link'] ?? accent;
  const quote = v['md-blockquote'] ?? accent;
  const h1 = v['md-h1'] ?? text;
  const h2 = v['md-h2'] ?? text;
  const h3 = v['md-h3'] ?? text;
  const codeBg = v['code-bg'] ?? '#f6f8fa';
  const codeText = v['code-text'] ?? '#24292f';
  const border = v['border'] ?? '#d0d7de';
  const muted = v['surface-muted'] ?? '#f6f8fa';
  return `body{background:${bg};color:${text}}.export-document{background:${bg};color:${text}}.export-document a{color:${link}}.export-document h1{color:${h1};border-bottom:1px solid ${border}}.export-document h2{color:${h2};border-bottom:1px solid ${border}}.export-document h3{color:${h3}}.export-document blockquote{border-left:3px solid ${quote};color:${textSecondary}}.export-document pre{background:${codeBg};color:${codeText}}.export-document code{color:${codeText}}.export-document table{border:1px solid ${border}}.export-document th{background:${muted}}.export-toc{border-color:${border};background:${muted}}.export-footer{border-top-color:${border};color:${textSecondary}}`;
}

export function applyExportTemplate(html: string, title: string, template: ExportTemplate, themeCss = '') {
  const safeTitle = escapeHtmlText(title);
  const headings = [...html.matchAll(/<h([1-3])[^>]*>(.*?)<\/h\1>/g)].map((heading) => `<li>${heading[2].replace(/<[^>]+>/g, '')}</li>`).join('');
  const cover = template.cover ? `<section class="export-cover"><h1>${safeTitle}</h1><p>Zeditor 导出文档</p></section>` : '';
  const toc = template.toc && headings ? `<nav class="export-toc"><strong>目录</strong><ol>${headings}</ol></nav>` : '';
  const watermark = template.watermark ? `<div class="export-watermark">${escapeHtmlText(template.watermark)}</div>` : '';
  const footer = template.headerFooter ? `<footer class="export-footer"><span>${safeTitle}</span></footer>` : '';
  const numbering = template.titleNumbering ? `.export-document{counter-reset:h1}.export-document h1{counter-reset:h2}.export-document h2{counter-reset:h3}.export-document h1:before{counter-increment:h1;content:counter(h1) '. '}.export-document h2:before{counter-increment:h2;content:counter(h1) '.' counter(h2) ' '}.export-document h3:before{counter-increment:h3;content:counter(h1) '.' counter(h2) '.' counter(h3) ' '}` : '';
  const css = `body{font-family:${safeFontFamily(template.font)};font-size:16px;line-height:${template.lineHeight};margin:0;color:#24292f} .export-document{max-width:900px;margin:auto;padding:${template.margin}mm;position:relative}.export-document h1{margin:1.55em 0 .7em;font-size:28px;line-height:1.3}.export-document h2{margin:1.4em 0 .65em;font-size:22px;line-height:1.35}.export-document h3{margin:1.25em 0 .55em;font-size:18px;line-height:1.4}.export-document h4,.export-document h5,.export-document h6{font-size:16px;line-height:1.45}.export-document p{margin:.7em 0}.export-document small{font-size:13px}.export-document table{font-size:14px}.export-document pre{padding:14px;border-radius:8px;overflow:auto;background:${template.codeTheme === 'dark' ? '#1f2937' : '#f6f8fa'};color:${template.codeTheme === 'dark' ? '#f9fafb' : '#24292f'};font-size:13px;line-height:1.6}.export-document code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.9em}.export-document mark{background:rgba(250,204,21,.35);padding:0 3px;border-radius:3px}.export-document .zeditor-callout{margin:14px 0;padding:10px 14px;border:1px solid #d0d7de;border-left:4px solid #356ae6;border-radius:6px;background:#f6f8fa}.export-document .zeditor-callout-tip,.export-document .zeditor-callout-success{border-left-color:#16a34a}.export-document .zeditor-callout-warning,.export-document .zeditor-callout-question{border-left-color:#d97706}.export-document .zeditor-callout-danger,.export-document .zeditor-callout-failure,.export-document .zeditor-callout-bug{border-left-color:#dc2626}.export-document .zeditor-callout-title{font-weight:600;margin-bottom:6px}.export-document .zeditor-toc{margin:14px 0;padding:12px 16px;border:1px solid #d0d7de;border-radius:6px;background:#f6f8fa}.export-document .zeditor-toc-list{list-style:none;padding:0;margin:6px 0 0}.export-document .zeditor-toc-depth-1{padding-left:16px}.export-document .zeditor-toc-depth-2{padding-left:32px}.export-document .zeditor-frontmatter{margin:0 0 16px;padding:8px 12px;border:1px solid #d0d7de;border-radius:6px;font-size:13px}.export-cover{min-height:60vh;display:grid;place-content:center;text-align:center;page-break-after:always}.export-cover h1{font-size:32px}.export-toc{page-break-after:always;padding:16px;border:1px solid #d0d7de;border-radius:8px}.export-watermark{position:fixed;inset:0;display:grid;place-items:center;pointer-events:none;opacity:.08;font-size:52px;transform:rotate(-28deg)}.export-footer{display:flex;justify-content:space-between;margin-top:32px;padding-top:12px;border-top:1px solid #d0d7de;font-size:12px;color:#57606a}@page{margin:${template.margin}mm}${numbering}${safeStyleText(template.customCss)}${themeCss}`;
  return `<style>${css}</style><main class="export-document" data-mermaid-theme="${template.mermaidTheme}">${watermark}${cover}${toc}${html}${footer}</main>`;
}
