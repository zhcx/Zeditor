import { useCallback, useEffect, useRef, useState } from 'react';
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import { loadMonaco } from './monacoLoader.ts';
import { isCodeFile, resolveCodeLanguage } from '../../utils/codeLanguages.ts';
import { ensureMonacoTheme } from '../../themes/monaco.ts';
import { resolveThemePreference } from '../../themes/apply.ts';
import { useAppStore } from '../../stores/appStore.ts';
import { installWikiCompletionProvider, registerSecondaryWikiPath } from '../../utils/wikiCompletionProvider.ts';
import { getFocusedSecondaryEditor, installEditorFocusTracking, setFocusedSecondaryEditor, type FocusedDocumentEditor } from '../../services/editorFocus.ts';
import { documentHistory } from '../../utils/documentHistory.ts';

installEditorFocusTracking();

const models = new Map<string, Monaco.editor.ITextModel>();

interface SecondaryEditorProps {
  tabId: string;
  title: string;
  content: string;
  modified: boolean;
  path: string | null;
  onClose: () => void;
}

/** 分栏中的独立源码编辑器；不竞争全局 EditorController。 */
export function SecondaryEditor({ tabId, title, content, modified, path, onClose }: SecondaryEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const modelRef = useRef<Monaco.editor.ITextModel | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const updateTabContent = useAppStore(state => state.updateTabContent);
  const saveTab = useAppStore(state => state.saveTab);
  const handleChange = useCallback((value: string) => updateTabContent(tabId, value, 'editor'), [tabId, updateTabContent]);
  const saveSecondary = useCallback(() => {
    if (modelRef.current) handleChange(modelRef.current.getValue());
    const tab = useAppStore.getState().tabs.find(item => item.id === tabId);
    if (tab?.path) void saveTab(tab.id, tab.path);
  }, [tabId, saveTab, handleChange]);
  const [ready, setReady] = useState(false);
  const theme = useAppStore(state => state.settings.appearance.theme);
  const themeOverrides = useAppStore(state => state.settings.appearance.theme_overrides);
  const suppressingExternalSyncRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let changeDisposer: Monaco.IDisposable | null = null;
    let focusDisposer: Monaco.IDisposable | null = null;
    let ownedModel: Monaco.editor.ITextModel | null = null;
    let focusedTarget: FocusedDocumentEditor | null = null;
    void loadMonaco().then(monaco => {
      if (cancelled || !hostRef.current) return;
      installWikiCompletionProvider(monaco);
      const uri = monaco.Uri.parse(`inmemory://zeditor-secondary/${encodeURIComponent(tabId)}`);
      const tab = useAppStore.getState().tabs.find(item => item.id === tabId);
      const initialContent = tab?.content ?? '';
      // 初始语言从 store 取；prop `path` 的变化由下方 effect 负责刷新，
      // 避免把 path 加进本 effect 依赖导致编辑器实例在路径变化时重建。
      const initialPath = tab?.path ?? null;
      const initialLanguage = resolveCodeLanguage(initialPath);
      let model = models.get(tabId);
      if (!model || model.uri.toString() !== uri.toString()) {
        model = monaco.editor.createModel(initialContent, initialLanguage, uri);
        models.set(tabId, model);
      } else {
        if (model.getValue() !== initialContent) model.setValue(initialContent);
        if (model.getLanguageId() !== initialLanguage) {
          monaco.editor.setModelLanguage(model, initialLanguage);
        }
      }
      ownedModel = model;
      modelRef.current = model;
      monacoRef.current = monaco;
      model.updateOptions(isCodeFile(initialPath)
        ? { tabSize: 4, indentSize: 4, insertSpaces: true }
        : { tabSize: 2, indentSize: 2 });
      const appearance = useAppStore.getState().settings.appearance;
      const resolvedTheme = ensureMonacoTheme(monaco, resolveThemePreference(appearance.theme), appearance.theme_overrides);
      const editor = monaco.editor.create(hostRef.current, {
        model,
        theme: resolvedTheme,
        automaticLayout: true,
        minimap: { enabled: false },
        wordWrap: 'on',
        fontSize: 14,
        lineNumbers: 'on',
        scrollBeyondLastLine: false,
        padding: { top: 12 },
      });
      editorRef.current = editor;
      changeDisposer = model.onDidChangeContent(() => {
        if (suppressingExternalSyncRef.current) return;
        handleChange(model!.getValue());
      });
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, saveSecondary);
      focusedTarget = {
        tabId,
        undo: () => { editor.trigger('native-menu', 'undo', null); },
        redo: () => { editor.trigger('native-menu', 'redo', null); },
        focus: () => editor.focus(),
      };
      focusDisposer = editor.onDidFocusEditorText(() => setFocusedSecondaryEditor(focusedTarget));
      setReady(true);
    });
    return () => {
      cancelled = true;
      changeDisposer?.dispose();
      focusDisposer?.dispose();
      if (focusedTarget && getFocusedSecondaryEditor() === focusedTarget) setFocusedSecondaryEditor(null);
      editorRef.current?.dispose();
      editorRef.current = null;
      modelRef.current = null;
      monacoRef.current = null;
      setReady(false);
      if (ownedModel) {
        if (models.get(tabId) === ownedModel) models.delete(tabId);
        ownedModel.dispose();
        ownedModel = null;
      }
      registerSecondaryWikiPath(tabId, null);
    };
  }, [tabId, saveSecondary, handleChange]);

  useEffect(() => {
    const model = modelRef.current;
    if (model && model.getValue() !== content) {
      const previous = model.getValue();
      suppressingExternalSyncRef.current = true;
      try {
        // 不用 setValue（会清空 Monaco 撤销栈）：以整段替换写入，保留本地撤销历史。
        model.pushEditOperations(
          [],
          [{ range: model.getFullModelRange(), text: content, forceMoveMarkers: true }],
          () => null,
        );
        // 同时写入共享文稿历史，使分栏与主编辑器/所见即所得共用撤销记录。
        documentHistory.get(tabId).push({ source: previous, caret: 0, timestamp: Date.now() }, { coalesce: false });
      } finally {
        suppressingExternalSyncRef.current = false;
      }
    }
    // 另存为改扩展名或分栏切换到代码文件时刷新语言与缩进。
    const language = resolveCodeLanguage(path);
    if (model && monacoRef.current && model.getLanguageId() !== language) {
      monacoRef.current.editor.setModelLanguage(model, language);
    }
    if (model) {
      model.updateOptions(isCodeFile(path)
        ? { tabSize: 4, indentSize: 4, insertSpaces: true }
        : { tabSize: 2, indentSize: 2 });
    }
    registerSecondaryWikiPath(tabId, path);
  }, [content, path, tabId, ready]);

  useEffect(() => {
    let cancelled = false;
    const syncTheme = () => {
      void loadMonaco().then(monaco => {
        if (cancelled) return;
        const appearance = useAppStore.getState().settings.appearance;
        monaco.editor.setTheme(ensureMonacoTheme(monaco, resolveThemePreference(appearance.theme), appearance.theme_overrides));
      });
    };
    syncTheme();
    window.addEventListener('zeditor-theme-change', syncTheme);
    return () => {
      cancelled = true;
      window.removeEventListener('zeditor-theme-change', syncTheme);
    };
  }, [theme, themeOverrides]);

  return (
    <section className="secondary-editor-pane" aria-label={`分栏编辑：${title}`}>
      <header className="secondary-editor-header">
        <span className="secondary-editor-title" title={path ?? title}>{modified ? '● ' : ''}{title}</span>
        <button type="button" onClick={saveSecondary} disabled={!modified || !path}>保存</button>
        <button type="button" onClick={onClose} aria-label="关闭分栏">×</button>
      </header>
      <div ref={hostRef} className="secondary-editor-host">
        {!ready && <div className="secondary-editor-loading">正在加载分栏编辑器…</div>}
      </div>
    </section>
  );
}
