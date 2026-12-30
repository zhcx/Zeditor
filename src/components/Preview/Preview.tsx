import { AppIcon } from '../Icons/AppIcon';
import { useShallow } from 'zustand/react/shallow';
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import 'katex/dist/katex.min.css';
import { useAppStore } from '../../stores/appStore';
import { useAIStore } from '../../stores/aiStore';
import { openWikiLink } from '../../services/wikiLinks';
import { findActiveSourceElement } from '../../utils/activeSourceLine';
import { findLocalHeadingTarget } from '../../utils/headingAnchors';
import { isWorkflowLikeFile } from '../../utils/workflowShape';
import {
  findImages,
  formatImageMarkdown,
  withImageSize,
  type ImageSpec,
} from '../../utils/imageSyntax';
import { ImagePropertiesModal } from '../Editor/ImagePropertiesModal';
import { open } from '@tauri-apps/plugin-shell';
import { toggleTaskLine } from '../../utils/taskList';
import { renderMarkdownToHtml } from '../../utils/markdownPipeline';
import { enhanceRenderedMarkdown } from '../../utils/markdownEnhancers';
import { patchPreviewContainer } from '../../utils/domPatch';
import { buildTocInnerHtml } from '../../utils/markdownExtensions';
import { sanitizeRenderedHtml } from '../../utils/safeHtml';
import { writeClipboardText } from '../../utils/clipboard';
import './code-language.css';

// 工作流查看器（含 YAML 解析器）只在真的遇到工作流时加载，不进入首帧关键路径。
const WorkflowViewer = lazy(() => import('../WorkflowViewer/WorkflowViewer').then(m => ({ default: m.WorkflowViewer })));

interface PreviewProps {
  className?: string;
  style?: React.CSSProperties;
  onScrollContainerReady?: (element: HTMLDivElement | null) => void;
  onContentRendered?: () => void;
  activeEditorLine?: number;
  onSourceLineClick?: (lineNumber: number) => void;
}

export function Preview({ className, style, onScrollContainerReady, onContentRendered, activeEditorLine = 1, onSourceLineClick }: PreviewProps) {
  const containerRef = useRef<HTMLElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // CSS variables handle normal Markdown theme changes without touching the
  // document tree. Mermaid SVGs bake their own colors, so only those need a
  // refresh when the theme changes.
  const resolvedThemeRef = useRef(document.documentElement.dataset.theme || 'dark');
  const contentRef = useRef('');
  const [mermaidThemeVersion, setMermaidThemeVersion] = useState(0);
  const [imageEditorIndex, setImageEditorIndex] = useState<number | null>(null);
  const [imageMenu, setImageMenu] = useState<{ x: number; y: number; index: number } | null>(null);
  // DOM 事件监听里需要 React 回调，用 ref 取最新实现，避免重建整个预览。
  const imageInteractionRef = useRef<{
    openEditor: (index: number) => void;
    openMenu: (event: MouseEvent, index: number) => void;
  }>({ openEditor: () => {}, openMenu: () => {} });
  const { content, settings, currentFile, activeTabId } = useAppStore(useShallow(state => ({ content: state.content, settings: state.settings, currentFile: state.currentFile, activeTabId: state.activeTabId })));
  const workflowViewerEnabled = settings.workflow?.render_in_preview !== false;
  // Markdown parsing, sanitization and DOM replacement are comparatively
  // expensive. Deferring them keeps Monaco's keystroke updates responsive.
  const deferredContent = useDeferredValue(content);
  // 用无分配的字符测试代替 trim()：后者每次按键都会复制一份与正文等大的字符串。
  const isEmpty = !/\S/.test(content);

  useEffect(() => {
    onScrollContainerReady?.(cardRef.current);
    return () => onScrollContainerReady?.(null);
  }, [onScrollContainerReady]);

  useEffect(() => {
    contentRef.current = content;
  }, [content]);

  // 内联工作流图里的「跳转」需要最新的回调，用 ref 取用避免重建整个预览。
  const workflowJumpRef = useRef(onSourceLineClick);
  useEffect(() => {
    workflowJumpRef.current = onSourceLineClick;
  }, [onSourceLineClick]);

  useEffect(() => {
    const handleThemeChange = (event: Event) => {
      resolvedThemeRef.current = (event as CustomEvent<string>).detail;

      // Avoid reparsing the entire preview on every theme switch. A full
      // render remains necessary only when rendered Mermaid SVG needs new
      // theme colors.
      if (/(?:```|~~~)[ \t]*mermaid(?:\s|$)/i.test(contentRef.current)) {
        setMermaidThemeVersion((version) => version + 1);
      }
    };

    window.addEventListener('zeditor-theme-change', handleThemeChange);
    return () => window.removeEventListener('zeditor-theme-change', handleThemeChange);
  }, []);

  const lastFullRenderKeyRef = useRef('');
  const persistentCleanupsRef = useRef<Array<() => void>>([]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    imageInteractionRef.current = {
      openEditor: (index) => setImageEditorIndex(index),
      openMenu: (event, index) => setImageMenu({ x: event.clientX, y: event.clientY, index }),
    };

    const html = renderMarkdownToHtml(deferredContent, { sourceLineAnchors: true });
    const fullRenderKey = `${currentFile ?? ''}|${mermaidThemeVersion}|${workflowViewerEnabled}|${settings.editor.auto_number_headings === true}|${settings.editor.link_preview !== false}`;
    const forceFull = lastFullRenderKeyRef.current !== fullRenderKey;
    lastFullRenderKeyRef.current = fullRenderKey;

    const { fullReplaced, changedElements } = patchPreviewContainer(container, html, forceFull);

    // 仅对变更的代码块补挂语言标签与一键复制按钮，避免重复插入
    const decorateCodeHeaders = (scope: Element) => {
      const codeNodes = scope.matches('pre')
        ? Array.from(scope.querySelectorAll(':scope > code'))
        : Array.from(scope.querySelectorAll('pre > code'));
      codeNodes.forEach((code) => {
        const pre = code.parentElement;
        if (!pre || pre.querySelector(':scope > .preview-code-language')) return;
        const language = Array.from(code.classList).find((name) => name.startsWith('language-'))?.slice(9) || '纯文本';
        const label = container.ownerDocument.createElement('span');
        label.className = 'preview-code-language';
        label.textContent = language;
        label.title = `代码语言：${language}`;

        const copyBtn = container.ownerDocument.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'preview-code-copy';
        copyBtn.textContent = '复制';
        copyBtn.title = '复制代码内容';
        copyBtn.setAttribute('aria-label', `复制 ${language} 代码`);
        copyBtn.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          void writeClipboardText(code.textContent ?? '').then((ok) => {
            if (!ok) return;
            copyBtn.textContent = '已复制 ✓';
            copyBtn.classList.add('is-copied');
            window.setTimeout(() => {
              copyBtn.textContent = '复制';
              copyBtn.classList.remove('is-copied');
            }, 1600);
          });
        });

        pre.classList.add('preview-code-block');
        pre.prepend(copyBtn);
        pre.prepend(label);
      });
    };

    if (fullReplaced) {
      persistentCleanupsRef.current.forEach((fn) => fn());
      persistentCleanupsRef.current = [];
      decorateCodeHeaders(container);
      onContentRendered?.();
      const cleanup = enhanceRenderedMarkdown(container, {
        scrollRoot: cardRef.current,
        source: deferredContent,
        documentPath: currentFile,
        workflowViewerEnabled,
        theme: resolvedThemeRef.current,
        autoNumberHeadings: settings.editor.auto_number_headings === true,
        linkPreview: settings.editor.link_preview !== false,
        onContentRendered,
        onJumpToLine: (line) => workflowJumpRef.current?.(line),
        onOpenImageEditor: (index) => imageInteractionRef.current.openEditor(index),
        onOpenImageMenu: (event, index) => imageInteractionRef.current.openMenu(event, index),
      });
      persistentCleanupsRef.current.push(cleanup);
    } else if (changedElements.length > 0) {
      changedElements.forEach((el) => {
        decorateCodeHeaders(el);
        if (el instanceof HTMLElement) {
          const cleanup = enhanceRenderedMarkdown(el, {
            scrollRoot: cardRef.current,
            source: deferredContent,
            documentPath: currentFile,
            workflowViewerEnabled,
            theme: resolvedThemeRef.current,
            autoNumberHeadings: false,
            linkPreview: settings.editor.link_preview !== false,
            onContentRendered,
            onJumpToLine: (line) => workflowJumpRef.current?.(line),
            onOpenImageEditor: (index) => imageInteractionRef.current.openEditor(index),
            onOpenImageMenu: (event, index) => imageInteractionRef.current.openMenu(event, index),
          });
          persistentCleanupsRef.current.push(cleanup);
        }
      });
      // 若文档有 [TOC]，用最新标题列表轻量刷新（不重跑整篇 enhancer）
      container.querySelectorAll<HTMLElement>('nav.zeditor-toc[data-zeditor-toc]').forEach((nav) => {
        nav.innerHTML = sanitizeRenderedHtml(buildTocInnerHtml(deferredContent, settings.editor.auto_number_headings === true));
      });
      onContentRendered?.();
    }

    return undefined;
  }, [deferredContent, mermaidThemeVersion, onContentRendered, currentFile, workflowViewerEnabled, settings.editor.auto_number_headings, settings.editor.link_preview]);

  useEffect(() => () => {
    persistentCleanupsRef.current.forEach((fn) => fn());
    persistentCleanupsRef.current = [];
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const activeElement = findActiveSourceElement(container, activeEditorLine);
    activeElement?.classList.add('is-active-source-block');

    return () => activeElement?.classList.remove('is-active-source-block');
  }, [activeEditorLine, deferredContent, mermaidThemeVersion]);

  const handleSourceClick = useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const clickedElement = event.target instanceof Element ? event.target : null;

    // 播放器自己处理播放、进度与音量点击，预览不再抢走这些操作。
    if (clickedElement?.closest('video, audio')) return;

    // 拖选文本后 mouseup 也会冒泡成 click：此时不能跳到源码行、也不能抢焦点，
    // 否则预览里的选区会被立刻清空，导致复制等操作失效。
    const activeSelection = window.getSelection();
    if (activeSelection && !activeSelection.isCollapsed) {
      const anchor = activeSelection.anchorNode;
      if (anchor && containerRef.current?.contains(anchor)) return;
    }

    // 任务列表交互：点击预览区 checkbox 直接切换编辑器源码中的 [ ] ↔ [x]
    if (clickedElement instanceof HTMLInputElement && clickedElement.matches('input.task-list-item-checkbox')) {
      event.preventDefault();
      const listItem = clickedElement.closest<HTMLElement>('li.task-list-item[data-source-line]');
      const lineNumber = Number(listItem?.dataset.sourceLine);
      const editor = useAppStore.getState().editorView;
      if (Number.isInteger(lineNumber) && lineNumber > 0 && editor
        && editor.getValue() === deferredContent && lineNumber <= editor.state.doc.lines) {
        const line = editor.line(lineNumber);
        // click 发生时浏览器已经切换 checked，源码才是可靠的当前状态。
        const toggled = toggleTaskLine(line.text);
        if (toggled !== line.text) {
          editor.replaceRange(line.from, line.to, toggled);
        }
        return;
      }
      return;
    }

    // Wiki 链接（双向链接）与 Wiki 嵌入卡片「打开源文档」跳转
    const wikiLink = clickedElement?.closest<HTMLElement>('.wiki-link[data-wiki-target], .wiki-embed-jump[data-wiki-target]');
    if (wikiLink) {
      event.preventDefault();
      const target = wikiLink.dataset.wikiTarget ?? '';
      const anchor = wikiLink.dataset.wikiAnchor || null;
      void openWikiLink(`[[${target}${anchor ? `#${anchor}` : ''}]]`, { documentPath: currentFile })
        .then((opened) => {
          if (!opened) useAIStore.getState().setStatus('error', `未找到笔记：${target || anchor || '链接目标'}`);
        });
      return;
    }

    const localLink = clickedElement?.closest<HTMLAnchorElement>('a[href^="#"]');
    const container = containerRef.current;
    if (localLink && container) {
      const destination = findLocalHeadingTarget(container, localLink.getAttribute('href') || '');
      if (destination) {
        event.preventDefault();
        destination.scrollIntoView({ block: 'start' });
        const destinationLine = Number(destination.dataset.sourceLine);
        if (Number.isFinite(destinationLine) && destinationLine > 0) onSourceLineClick?.(destinationLine);
        return;
      }
    }

    // External links must open in the system browser. Letting the webview
    // follow them would navigate the whole application away from the document.
    const externalLink = clickedElement?.closest<HTMLAnchorElement>('a[href]');
    if (externalLink) {
      const rawHref = externalLink.getAttribute('href') || '';
      if (rawHref && !rawHref.startsWith('#')) {
        event.preventDefault();
        let url: string;
        try {
          url = new URL(rawHref, window.location.href).href;
        } catch {
          url = rawHref;
        }
        if ('__TAURI_INTERNALS__' in window) {
          void open(url).catch(() => window.open(url, '_blank', 'noopener,noreferrer'));
        } else {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
        return;
      }
    }

    const target = clickedElement
      ? clickedElement.closest<HTMLElement>('[data-source-line]')
      : null;
    const lineNumber = Number(target?.dataset.sourceLine);
    if (Number.isFinite(lineNumber) && lineNumber > 0) onSourceLineClick?.(lineNumber);
  }, [currentFile, onSourceLineClick, deferredContent]);

  // 只有图片属性弹窗 / 右键菜单打开时才需要图片列表：此前每按键都对全文跑一遍
  // findImages（正则扫描随文档长度线性增长），但绝大多数输入与图片毫无关系。
  const imageUiOpen = imageEditorIndex !== null || imageMenu !== null;
  const documentImages = useMemo(
    () => (imageUiOpen ? findImages(content) : []),
    [content, imageUiOpen],
  );
  const editingImage = imageEditorIndex !== null ? documentImages[imageEditorIndex] ?? null : null;
  const menuImage = imageMenu ? documentImages[imageMenu.index] ?? null : null;
  const imageMenuIndex = imageMenu?.index ?? null;

  // 图片编辑始终基于最新源码：DOM 事件里的下标只在本次渲染内有效。
  const applyImageSpec = useCallback((index: number, spec: ImageSpec) => {
    const store = useAppStore.getState();
    const editor = store.editorView;
    const match = findImages(store.content)[index];
    if (!editor || !match) return;
    editor.replaceRange(match.from, match.to, formatImageMarkdown(spec));
    editor.focus();
  }, []);

  const resizeImage = useCallback((index: number, width?: number) => {
    const match = findImages(useAppStore.getState().content)[index];
    if (!match) return;
    applyImageSpec(index, withImageSize({
      alt: match.alt,
      src: match.src,
      ...(match.title ? { title: match.title } : {}),
    }, width));
  }, [applyImageSpec]);

  const deleteImage = useCallback((index: number) => {
    const store = useAppStore.getState();
    const editor = store.editorView;
    const match = findImages(store.content)[index];
    if (!editor || !match) return;
    // 图片独占一行时连行一起删除，避免留下一行空白。
    const line = editor.lineAt(match.from);
    const aloneOnLine = line.text.trim() === match.raw.trim();
    editor.replaceRange(
      aloneOnLine ? line.from : match.from,
      aloneOnLine ? Math.min(line.to + 1, editor.getValue().length) : match.to,
      '',
    );
    editor.focus();
  }, []);

  useEffect(() => {
    if (!imageMenu) return undefined;
    const close = () => setImageMenu(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [imageMenu]);

  const containerStyle: React.CSSProperties = {
    fontFamily: settings.appearance.font_family,
    fontSize: 'var(--font-content-size)',
    lineHeight: settings.appearance.line_height,
  };

  // 独立的工作流文件（`.github/workflows/*.yml` 或内容可识别为工作流的 YAML）：
  // 右侧预览区直接给依赖图与结构化编辑器，左侧编辑器仍然是源码本身，
  // 形成与参考实现一致的分屏工作流视图。
  if (workflowViewerEnabled && isWorkflowLikeFile(currentFile, content)) {
    return (
      <div
        className={`preview-container preview-container-workflow ${className || ''}`}
        style={{ ...containerStyle, ...style }}
      >
        <div ref={cardRef} className="preview-card preview-card-workflow">
          <Suspense fallback={<div className="workflow-viewer-loading">正在加载工作流查看器…</div>}>
            <WorkflowViewer
              key={activeTabId ?? currentFile ?? 'workflow'}
              source={content}
              editable
              title={currentFile ?? undefined}
              preserveFormat={settings.workflow?.preserve_format !== false}
              onApply={(nextSource) => {
                const editor = useAppStore.getState().editorView;
                if (!editor) return;
                // 结构化编辑的结果写回编辑器，形成一次可撤销的编辑，
                // 由用户按 Ctrl+S 决定何时落盘。
                editor.replaceRange(0, editor.getValue().length, nextSource);
              }}
              onJumpToLine={(line) => {
                const editor = useAppStore.getState().editorView;
                if (!editor) return;
                const target = Math.max(1, Math.min(line, editor.state.doc.lines));
                const info = editor.line(target);
                editor.setSelection(info.from);
                editor.revealOffset(info.from);
                editor.focus();
              }}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`preview-container ${className || ''}`}
      style={{ ...containerStyle, ...style }}
    >
      <div ref={cardRef} className={`preview-card ${isEmpty ? 'is-empty' : ''}`}>
        <article ref={containerRef} className="preview-document markdown-body" onClick={handleSourceClick} />
        {isEmpty && (
          <div className="preview-empty-state">
            <span className="preview-empty-mark" aria-hidden="true"><AppIcon name="arrowUpRight" size={16} /></span>
            <strong>预览将在这里显示</strong>
            <span>开始写作后，这里会呈现舒适的阅读排版。</span>
          </div>
        )}
      </div>
      {imageMenu && menuImage && imageMenuIndex !== null && (
        <div
          className="preview-image-menu"
          role="menu"
          aria-label="图片操作"
          style={{
            left: Math.max(8, Math.min(imageMenu.x, window.innerWidth - 180)),
            top: Math.max(8, Math.min(imageMenu.y, window.innerHeight - 230)),
          }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button type="button" role="menuitem" onClick={() => { resizeImage(imageMenuIndex, 240); setImageMenu(null); }}>小 (240px)</button>
          <button type="button" role="menuitem" onClick={() => { resizeImage(imageMenuIndex, 420); setImageMenu(null); }}>中 (420px)</button>
          <button type="button" role="menuitem" onClick={() => { resizeImage(imageMenuIndex, 640); setImageMenu(null); }}>大 (640px)</button>
          <button type="button" role="menuitem" onClick={() => { resizeImage(imageMenuIndex, undefined); setImageMenu(null); }}>原始尺寸</button>
          <div className="preview-image-menu-divider" role="separator" />
          <button type="button" role="menuitem" onClick={() => { setImageEditorIndex(imageMenuIndex); setImageMenu(null); }}>编辑属性…</button>
          <button type="button" role="menuitem" onClick={() => { void navigator.clipboard.writeText(menuImage.src); setImageMenu(null); }}>复制路径</button>
          <button type="button" role="menuitem" className="is-danger" onClick={() => { deleteImage(imageMenuIndex); setImageMenu(null); }}>删除图片</button>
        </div>
      )}
      {editingImage && (
        <ImagePropertiesModal
          spec={editingImage}
          onApply={(spec) => {
            if (imageEditorIndex !== null) applyImageSpec(imageEditorIndex, spec);
            setImageEditorIndex(null);
          }}
          onClose={() => setImageEditorIndex(null)}
        />
      )}
    </div>
  );
}
