import { useMemo, useRef, useState } from 'react';
import { renderFormula } from '../../utils/markdownPipeline';
import { sanitizeRenderedHtml } from '../../utils/safeHtml';
import { formatMathBlockSource, parseMathBlockSource } from '../../utils/wysiwyg/mathBlock';
import { formatShortcut } from '../../utils/platformShortcuts';

export interface WysiwygMathBlockProps {
  source: string;
  onApply: (nextSource: string) => void;
  onClose: () => void;
}

const MATH_SNIPPETS: ReadonlyArray<{ label: string; insert: string }> = [
  { label: '分式', insert: '\\frac{a}{b}' },
  { label: '求和', insert: '\\sum_{i=1}^{n} ' },
  { label: '积分', insert: '\\int_{a}^{b} f(x)\\,dx' },
  { label: '根号', insert: '\\sqrt{x}' },
  { label: '上标', insert: 'x^{2}' },
  { label: '下标', insert: 'x_{i}' },
  { label: '矩阵', insert: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}' },
  { label: '对齐', insert: '\\begin{aligned}\n  a &= b + c \\\\\n  &= d\n\\end{aligned}' },
];

/**
 * Typora 级块公式就地实时编辑器：
 * 上方为等宽 LaTeX 源码输入与常用符号快捷条，下方同步实时渲染 KaTeX 预览。
 */
export function WysiwygMathBlock({ source, onApply, onClose }: WysiwygMathBlockProps) {
  const parsed = useMemo(() => parseMathBlockSource(source), [source]);
  const style = parsed?.style ?? 'dollar';
  const [tex, setTex] = useState(parsed?.tex ?? '');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const previewHtml = useMemo(() => {
    if (!tex.trim()) return '<span class="wysiwyg-math-empty">输入 LaTeX 公式，此处实时预览</span>';
    return sanitizeRenderedHtml(renderFormula(tex, true));
  }, [tex]);

  const commit = () => {
    onApply(formatMathBlockSource(tex, style));
  };

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setTex((prev) => `${prev}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? tex.length;
    const end = el.selectionEnd ?? tex.length;
    const next = tex.slice(0, start) + snippet + tex.slice(end);
    setTex(next);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  return (
    <div
      className="wysiwyg-math-editor"
      contentEditable={false}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="wysiwyg-math-toolbar">
        <span className="wysiwyg-math-badge">LaTeX 公式</span>
        <div className="wysiwyg-math-snippets" role="group" aria-label="常用公式符号">
          {MATH_SNIPPETS.map((item) => (
            <button
              key={item.label}
              type="button"
              className="wysiwyg-math-chip"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insertSnippet(item.insert)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="wysiwyg-math-actions">
          <button type="button" className="wysiwyg-math-btn" onClick={onClose}>取消</button>
          <button type="button" className="wysiwyg-math-btn is-primary" onClick={commit} title={formatShortcut('Ctrl+Enter 确认')}>完成</button>
        </div>
      </div>
      <textarea
        ref={textareaRef}
        className="wysiwyg-math-input"
        aria-label="编辑块级数学公式"
        spellCheck={false}
        autoFocus
        rows={Math.max(2, Math.min(8, tex.split('\n').length + 1))}
        value={tex}
        onChange={(event) => setTex(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
        }}
      />
      <div
        className="wysiwyg-math-preview"
        aria-live="polite"
        dangerouslySetInnerHTML={{ __html: previewHtml }}
      />
    </div>
  );
}
