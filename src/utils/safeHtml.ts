import DOMPurify from 'dompurify';

const VIDEO_EMBED_HOSTS = new Set([
  'www.youtube-nocookie.com',
  'player.bilibili.com',
  'player.vimeo.com',
]);

// Markdown 管线生成、净化后仍需保留的 data-*（源码行号、wiki 链接、公式、媒体占位等）。
// 关闭 DOMPurify 对 data-* 的全放行后，只放行这一份白名单——否则任意节点都能伪造
// data-zeditor-video-src 触发 iframe 重建。
const ALLOWED_DATA_ATTRIBUTES = [
  'data-callout',
  'data-callout-fold',
  'data-display',
  'data-footnote-content',
  'data-footnote-name',
  'data-frontmatter-count',
  'data-source-line',
  'data-tex',
  'data-wiki-anchor',
  'data-wiki-embed',
  'data-wiki-target',
  'data-zeditor-media-key',
  'data-zeditor-media-kind',
  'data-zeditor-media-poster',
  'data-zeditor-media-src',
  'data-zeditor-media-title',
  'data-zeditor-toc',
  'data-zeditor-video-src',
  'data-zeditor-video-title',
];

export function isAllowedVideoEmbedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    const host = url.hostname.toLowerCase();
    if (!VIDEO_EMBED_HOSTS.has(host)) return false;
    if (host === 'www.youtube-nocookie.com') return /^\/embed\/[\w-]{6,}$/.test(url.pathname);
    if (host === 'player.bilibili.com') return url.pathname === '/player.html';
    if (host === 'player.vimeo.com') return /^\/video\/\d+$/.test(url.pathname);
    return false;
  } catch {
    return false;
  }
}

/**
 * Sanitize HTML produced from Markdown before it reaches WebView2 or the PDF
 * renderer. Video iframes are rebuilt only for the small host allowlist used
 * by Preview's explicit @[video](...) extension.
 */
export interface SanitizeRenderedHtmlOptions {
  /**
   * 允许 Mermaid 渲染器自己生成的 <style>（位于 <svg> 内）保留。
   * 其余调用一律不保留 <style>，避免全局 CSS 注入。
   */
  allowSvgStyle?: boolean;
}

export function sanitizeRenderedHtml(unsafeHtml: string, options: SanitizeRenderedHtmlOptions = {}): string {
  const sanitized = DOMPurify.sanitize(unsafeHtml, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'base', 'image', 'feImage'],
    FORBID_ATTR: ['srcdoc'],
    ALLOW_DATA_ATTR: false,
    ADD_ATTR: ALLOWED_DATA_ATTRIBUTES,
  }) as string;

  const template = document.createElement('template');
  template.innerHTML = sanitized;

  // 预览把 HTML 注入宿主 DOM（尚未隔离到 Shadow DOM），<style> 会升级为全局样式。
  // 默认全部移除；只有 Mermaid 渲染器自己生成的 SVG 样式（allowSvgStyle）才保留。
  template.content.querySelectorAll('style').forEach((style) => {
    if (!options.allowSvgStyle || !style.closest('svg')) style.remove();
  });

  template.content.querySelectorAll<HTMLAnchorElement>('a[target]').forEach((link) => {
    if (link.target.trim().toLowerCase() !== '_self') {
      link.rel = 'noopener noreferrer';
    }
  });

  template.content.querySelectorAll<HTMLElement>('figure[data-zeditor-video-src]').forEach((figure) => {
    const src = figure.dataset.zeditorVideoSrc || '';
    figure.removeAttribute('data-zeditor-video-src');
    if (!isAllowedVideoEmbedUrl(src)) return;

    const iframe = document.createElement('iframe');
    iframe.src = src;
    iframe.title = figure.dataset.zeditorVideoTitle || 'Video';
    iframe.loading = 'lazy';
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups');
    iframe.allow = 'accelerometer; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    figure.removeAttribute('data-zeditor-video-title');
    figure.prepend(iframe);
  });

  return template.innerHTML;
}
