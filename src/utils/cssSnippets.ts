/**
 * cssSnippets — 用户自定义 CSS 片段与 Typora CSS 主题安全热加载引擎。
 *
 * 安全策略：阻断 `@import`、外部网络 `url(http/https/...)`、`expression()`、
 * `javascript:`、`behavior:` 与 `-moz-binding`，保留完整排版、配色与布局控制。
 * 不依赖 DOM（applyCssSnippetsToDocument 除外），可直接由 node:test 测试。
 */

export interface CssSnippet {
  id: string;
  name: string;
  enabled: boolean;
  css: string;
  updatedAt: number;
}

const MAX_SNIPPET_BYTES = 100 * 1024;

export function sanitizeCssSnippet(raw: string): { css: string; warnings: string[] } {
  const warnings: string[] = [];
  let css = raw.slice(0, MAX_SNIPPET_BYTES);
  if (raw.length > MAX_SNIPPET_BYTES) {
    warnings.push('CSS 片段超过 100 KB 上限，已截断尾部内容');
  }

  // 移除 HTML 闭合标签防止意外跳出 <style>
  if (/<\/style/i.test(css)) {
    css = css.replace(/<\/style/gi, '/* blocked */');
    warnings.push('已移除非法的 </style> 片段');
  }

  // 阻断 @import 防止外联加载或绕过校验
  if (/@import\b/i.test(css)) {
    css = css.replace(/@import\b[^;\n]*;?/gi, '/* @import blocked */');
    warnings.push('出于安全考虑已拦截 @import 规则');
  }

  // 阻断外链/脚本 url(...)（允许 data:image/... 内嵌小图与本地相对片段）
  css = css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (match, _q, inner: string) => {
    const trimmed = inner.trim();
    if (/^(?:https?:|\/\/|javascript:|vbscript:|file:)/i.test(trimmed)) {
      warnings.push('已拦截 CSS 中的外部或脚本 URL 引用');
      return 'none';
    }
    return match;
  });

  // 阻断旧式脚本执行属性
  if (/expression\s*\(|-moz-binding\s*:|behavior\s*:/i.test(css)) {
    css = css.replace(/expression\s*\([^)]*\)/gi, 'none')
      .replace(/-moz-binding\s*:[^;}\n]*/gi, '')
      .replace(/behavior\s*:[^;}\n]*/gi, '');
    warnings.push('已移除不安全的遗留 CSS 属性');
  }

  return { css, warnings };
}

/** 将 Typora 主题中常见的 `#write` 正文容器选择器自动适配为 Zeditor 正文画布。 */
export function adaptTyporaCssToZeditor(raw: string): { css: string; adapted: boolean } {
  if (!/#write\b/.test(raw)) return { css: raw, adapted: false };
  const css = raw.replace(/#write\b/g, ':is(.preview-document.markdown-body, .wysiwyg-document)');
  return { css, adapted: true };
}

export function buildCombinedSnippetsCss(snippets: readonly CssSnippet[]): string {
  return snippets
    .filter((item) => item.enabled && item.css.trim().length > 0)
    .map((item) => {
      const { css } = sanitizeCssSnippet(item.css);
      return `/* snippet: ${item.name.replace(/\*\//g, '')} */\n${css}`;
    })
    .join('\n\n');
}

const STYLE_ELEMENT_ID = 'zeditor-user-css-snippets';

/** 热注入或移除用户启用的 CSS 片段，即时生效无需重启。 */
export function applyCssSnippetsToDocument(
  snippets: readonly CssSnippet[] | undefined,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
  if (!doc?.head) return;
  const combined = snippets && snippets.length > 0 ? buildCombinedSnippetsCss(snippets) : '';
  let styleEl = doc.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (!combined) {
    styleEl?.remove();
    return;
  }
  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.id = STYLE_ELEMENT_ID;
    doc.head.appendChild(styleEl);
  }
  if (styleEl.textContent !== combined) {
    styleEl.textContent = combined;
  }
}
