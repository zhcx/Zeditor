import { useRef, useState } from 'react';
import { AppIcon } from '../Icons/AppIcon';
import {
  adaptTyporaCssToZeditor,
  sanitizeCssSnippet,
  type CssSnippet,
} from '../../utils/cssSnippets';

export interface CssSnippetsPanelProps {
  snippets: CssSnippet[];
  onChange: (next: CssSnippet[]) => void;
}

/** 外观设置内的 CSS Snippets 与 Typora CSS 主题热加载管理面板。 */
export function CssSnippetsPanel({ snippets, onChange }: CssSnippetsPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const addBlank = () => {
    const id = `snip_${Date.now().toString(36)}`;
    const next: CssSnippet = {
      id,
      name: `自定义样式 ${snippets.length + 1}`,
      enabled: true,
      css: '/* 作用域提示：正文容器为 .preview-document.markdown-body 与 .wysiwyg-document */\n.preview-document.markdown-body h1 {\n  letter-spacing: -0.02em;\n}\n',
      updatedAt: Date.now(),
    };
    onChange([...snippets, next]);
    setEditingId(id);
    setNotice('已新建 CSS 片段，修改即实时生效');
  };

  const handleImportCss = async (file: File | undefined) => {
    if (!file) return;
    const raw = await file.text();
    const { css: adaptedCss, adapted } = adaptTyporaCssToZeditor(raw);
    const { css: cleanCss, warnings } = sanitizeCssSnippet(adaptedCss);
    const id = `snip_${Date.now().toString(36)}`;
    const next: CssSnippet = {
      id,
      name: file.name.replace(/\.css$/i, ''),
      enabled: true,
      css: cleanCss,
      updatedAt: Date.now(),
    };
    onChange([...snippets, next]);
    setEditingId(id);
    const details = [
      adapted ? '已自动适配 Typora #write 选择器' : '',
      warnings.length > 0 ? warnings[0] : '',
    ].filter(Boolean).join('；');
    setNotice(`已导入「${next.name}」${details ? `（${details}）` : ''}`);
  };

  const updateSnippet = (id: string, patch: Partial<CssSnippet>) => {
    onChange(snippets.map((item) => (item.id === id ? { ...item, ...patch, updatedAt: Date.now() } : item)));
  };

  const removeSnippet = (id: string) => {
    onChange(snippets.filter((item) => item.id !== id));
    if (editingId === id) setEditingId(null);
  };

  return (
    <div className="css-snippets-panel">
      <div className="css-snippets-header">
        <div className="css-snippets-actions">
          <button type="button" onClick={addBlank}><AppIcon name="plus" size={14} />新建 CSS 片段</button>
          <button type="button" onClick={() => fileInputRef.current?.click()}>
            <AppIcon name="upload" size={14} />导入 .css / Typora 主题
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".css,text/css"
            style={{ display: 'none' }}
            onChange={(event) => {
              void handleImportCss(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </div>
        {notice && <p className="css-snippets-notice">{notice}</p>}
      </div>

      {snippets.length === 0 ? (
        <p className="css-snippets-empty">
          暂无 CSS 片段。支持直接导入 Typora 主题 `.css` 文件（自动适配 `#write` 容器）或编写自定义排版样式，开启后实时热加载。
        </p>
      ) : (
        <div className="css-snippets-list">
          {snippets.map((item) => {
            const isEditing = editingId === item.id;
            return (
              <div key={item.id} className="css-snippet-item">
                <div className="css-snippet-row">
                  <input
                    type="checkbox"
                    aria-label={`启用 ${item.name}`}
                    checked={item.enabled}
                    onChange={(event) => updateSnippet(item.id, { enabled: event.target.checked })}
                  />
                  <input
                    type="text"
                    className="css-snippet-name"
                    aria-label="片段名称"
                    value={item.name}
                    onChange={(event) => updateSnippet(item.id, { name: event.target.value })}
                  />
                  <button type="button" onClick={() => setEditingId(isEditing ? null : item.id)}>
                    {isEditing ? '收起' : '编辑 CSS'}
                  </button>
                  <button type="button" className="is-danger" aria-label={`删除 ${item.name}`} onClick={() => removeSnippet(item.id)}>
                    <AppIcon name="trash" size={13} />
                  </button>
                </div>
                {isEditing && (
                  <textarea
                    className="css-snippet-editor"
                    spellCheck={false}
                    rows={6}
                    value={item.css}
                    onChange={(event) => updateSnippet(item.id, { css: event.target.value })}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
