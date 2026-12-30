/**
 * cm6Theme — 将 Zeditor 语义 CSS 变量直接映射到 CodeMirror 6 视图与语法高亮主题。
 *
 * 全程引用 `var(--ui-*)`、`var(--md-*)`、`var(--font-*)` 语义令牌，
 * 自动跟随浅色 / 深色 / 护眼 / 排版风格预设与自定义主题覆盖，零硬编码色值。
 */
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

export const zeditorCm6Theme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--ui-bg-editor, var(--bg-editor))',
    color: 'var(--ui-text-primary, var(--text-primary))',
    fontFamily: 'var(--font-content, inherit)',
    fontSize: 'var(--editor-font-size, 16px)',
    lineHeight: 'var(--editor-line-height, 1.75)',
    letterSpacing: 'var(--editor-letter-spacing, 0px)',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'inherit',
    lineHeight: 'inherit',
  },
  '.cm-content': {
    padding: '28px clamp(16px, 4vw, 48px) 42vh 8px',
    caretColor: 'var(--ui-accent, var(--accent-color))',
    flex: '1 1 auto',
    width: '100%',
    maxWidth: 'var(--cm6-content-max-width, 100%)',
    marginRight: 'auto',
  },
  '.cm-line': {
    padding: '2px 0',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--ui-accent, var(--accent-color))',
    borderLeftWidth: '2px',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--ui-accent-soft, rgba(59, 130, 246, 0.22))',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--ui-surface-subtle, transparent)',
    borderRadius: '4px',
  },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--ui-text-muted, var(--text-muted))',
    border: 'none',
    marginLeft: 'auto',
    paddingLeft: '12px',
  },
  '.cm-panels': {
    backgroundColor: 'var(--ui-bg-panel, var(--bg-secondary))',
    color: 'var(--ui-text-primary, var(--text-primary))',
    borderColor: 'var(--ui-border-subtle, var(--border-color))',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--ui-bg-elevated, var(--bg-secondary))',
    color: 'var(--ui-text-primary, var(--text-primary))',
    border: '1px solid var(--ui-border-subtle, var(--border-color))',
    borderRadius: '8px',
    boxShadow: 'var(--ui-shadow-md, 0 8px 24px rgba(0, 0, 0, 0.14))',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--ui-accent-soft, rgba(59, 130, 246, 0.16))',
    color: 'var(--ui-text-primary, var(--text-primary))',
  },
});

export const zeditorCm6Highlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: t.heading1, fontWeight: '700', fontSize: '1.75em', color: 'var(--md-heading, var(--ui-text-primary))' },
    { tag: t.heading2, fontWeight: '700', fontSize: '1.45em', color: 'var(--md-heading, var(--ui-text-primary))' },
    { tag: t.heading3, fontWeight: '650', fontSize: '1.22em', color: 'var(--md-heading, var(--ui-text-primary))' },
    { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '600', color: 'var(--md-heading, var(--ui-text-primary))' },
    { tag: t.strong, fontWeight: '700' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through', opacity: '0.72' },
    { tag: t.link, color: 'var(--ui-accent, var(--accent-color))', textDecoration: 'underline' },
    { tag: t.url, color: 'var(--ui-text-muted, var(--text-muted))' },
    { tag: [t.monospace, t.processingInstruction], fontFamily: 'var(--font-mono, monospace)', color: 'var(--ui-accent, var(--accent-color))' },
    { tag: [t.quote, t.meta, t.comment], color: 'var(--ui-text-muted, var(--text-muted))' },
    { tag: t.keyword, color: 'var(--ui-accent, var(--accent-color))', fontWeight: '500' },
    { tag: t.string, color: 'var(--ui-success, var(--text-primary))' },
    { tag: t.number, color: 'var(--ui-warning, var(--text-primary))' },
  ]),
);
