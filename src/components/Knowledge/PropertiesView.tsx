import { useMemo, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { AppIcon } from '../Icons/AppIcon.tsx';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { useAppStore } from '../../stores/appStore.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import { parseFrontmatter, updateFrontmatter } from '../../utils/frontmatter.ts';
import { isActiveEditorDocument } from '../../utils/editorDocumentIdentity.ts';
import { propertyText } from './knowledgeModel.ts';
import { KnowledgeEmpty, KnowledgeError } from './KnowledgeStates.tsx';

const FIELDS = [
  { key: 'title', label: '标题' },
  { key: 'status', label: '状态' },
  { key: 'tags', label: '标签' },
  { key: 'due', label: '截止日期' },
] as const;

const CORE_KEYS: string[] = FIELDS.map(field => field.key);

/** 属性值输入：逗号分隔视为数组；其余为普通字符串，空值返回 null（表示移除）。 */
function parseValue(key: string, raw: string): unknown {
  if (key === 'tags' || /[,，]/.test(raw)) return raw.split(/[,，]+/).map(item => item.trim()).filter(Boolean);
  return raw.trim() || null;
}

export function PropertiesView() {
  const currentFile = useAppStore(state => state.currentFile);
  const content = useAppStore(state => state.content);
  const activeTabId = useAppStore(state => state.activeTabId);
  const tab = useAppStore(state => state.tabs.find(item => item.id === state.activeTabId));
  const parsed = useMemo(() => parseFrontmatter(content), [content]);
  const [error, setError] = useState<string | null>(null);
  const [draftKey, setDraftKey] = useState('');
  const [draftValue, setDraftValue] = useState('');
  const snapshotSource = content;
  const snapshotPath = currentFile;
  const snapshotTabId = activeTabId;
  const editable = Boolean(tab && tab.id === activeTabId && tab.path === currentFile && tab.content === content && !parsed.errors.length);
  const entries = useMemo(() => {
    const keys = Object.keys(parsed.data);
    const ordered = [...CORE_KEYS.filter(key => keys.includes(key)), ...keys.filter(key => !CORE_KEYS.includes(key))];
    return ordered.map(key => ({ key, label: FIELDS.find(field => field.key === key)?.label ?? key }));
  }, [parsed.data]);

  /** 校验文档身份后，用一次全文替换写入 frontmatter 补丁。 */
  const applyPatch = (patch: Record<string, unknown | null>): boolean => {
    if (!editable || !snapshotTabId) return false;
    try {
      const app = useAppStore.getState();
      if (app.activeTabId !== snapshotTabId || app.currentFile !== snapshotPath || app.content !== snapshotSource) {
        setError('文档已切换或内容已变化，请重新编辑'); return false;
      }
      if (app.activeTabId === snapshotTabId) app.editorView?.flushPendingEdits?.();
      const latest = useAppStore.getState();
      const latestTab = latest.tabs.find(item => item.id === snapshotTabId);
      if (!isActiveEditorDocument(snapshotTabId, snapshotSource, latest)
        || latest.currentFile !== snapshotPath || latestTab?.path !== snapshotPath) {
        setError('编辑器身份已变化，未写入旧文档'); return false;
      }
      const nextContent = updateFrontmatter(snapshotSource, patch);
      const controller = latest.editorView;
      const controllerOwnsDocument = controller
        && (controller.tabId === undefined || controller.tabId === snapshotTabId)
        && controller.getValue() === snapshotSource;
      if (controllerOwnsDocument) controller.replaceRange(0, snapshotSource.length, nextContent);
      else latest.updateTabContent(snapshotTabId, nextContent, 'external');
      if (snapshotPath) useKnowledgeStore.getState().upsertCurrentContent(snapshotPath, nextContent);
      setError(null);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    }
  };

  const commit = (key: string, raw: string) => {
    if (!editable) return;
    // 未做改动时直接返回，避免失焦把 boolean / number / object 强转成字符串。
    if (raw === valueFor(key)) { setError(null); return; }
    const value = key === 'tags' || Array.isArray(parsed.data[key])
      ? raw.split(/[,，]+/).map(item => item.trim()).filter(Boolean)
      : raw.trim() || null;
    if (JSON.stringify(parsed.data[key]) === JSON.stringify(value)) { setError(null); return; }
    applyPatch({ [key]: value });
  };
  const rename = (oldKey: string, rawKey: string) => {
    const newKey = rawKey.trim();
    if (!editable || !newKey || newKey === oldKey) return;
    if (parsed.data[newKey] !== undefined) { setError(`属性「${newKey}」已存在，不能重名`); return; }
    applyPatch({ [oldKey]: null, [newKey]: parsed.data[oldKey] });
  };
  const remove = (key: string) => {
    if (!editable) return;
    applyPatch({ [key]: null });
  };
  const add = () => {
    const key = draftKey.trim();
    if (!editable) return;
    if (!key) { setError('请输入属性名'); return; }
    if (parsed.data[key] !== undefined) { setError(`属性「${key}」已存在`); return; }
    const value = parseValue(key, draftValue);
    if (value === null || (Array.isArray(value) && value.length === 0)) { setError('请输入属性值'); return; }
    if (applyPatch({ [key]: value })) {
      setDraftKey('');
      setDraftValue('');
    }
  };
  const blur = (key: string) => (event: FocusEvent<HTMLInputElement>) => commit(key, event.currentTarget.value);
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
  };
  const enterAdd = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') { event.preventDefault(); add(); }
  };
  const valueFor = (key: string) => {
    if (key === 'title') return propertyText(parsed.data.title ?? knowledgeIndexService.get(snapshotPath || '')?.title);
    const value = parsed.data[key];
    return Array.isArray(value) ? value.join(', ') : propertyText(value);
  };

  if (!tab) return <KnowledgeEmpty title="没有当前文档" icon="notebook">打开一篇文档后可编辑 frontmatter 属性。</KnowledgeEmpty>;
  return (
    <div className="knowledge-properties">
      <div className="knowledge-toolbar"><span className="knowledge-hint">{snapshotPath || '未保存文档'}</span></div>
      <p className="knowledge-hint">属性名与属性值都可以直接修改；回车或失焦保存。「添加属性」可新增任意属性，「删除」会从 frontmatter 移除该属性。一次修改只产生一次全文替换；多个值用逗号分隔会保存为数组。</p>
      {parsed.errors.length > 0 && <KnowledgeError message={`YAML 错误，属性编辑已禁用：${parsed.errors.join('；')}`} />}
      {error && <KnowledgeError message={error} />}
      <table className="knowledge-table knowledge-properties-table">
        <thead><tr><th>属性</th><th>值</th><th className="knowledge-property-actions-head">操作</th></tr></thead>
        <tbody>{entries.map(entry => (
          <tr key={entry.key}>
            <th scope="row">
              <input
                className="knowledge-property-key"
                aria-label={`属性名 ${entry.key}`}
                defaultValue={entry.key}
                key={`key:${snapshotTabId}:${snapshotPath}:${entry.key}:${content}`}
                disabled={!editable}
                onBlur={event => rename(entry.key, event.currentTarget.value)}
                onKeyDown={enter}
              />
            </th>
            <td><input aria-label={entry.label} defaultValue={valueFor(entry.key)} key={`${snapshotTabId}:${snapshotPath}:${entry.key}:${content}`} disabled={!editable} onBlur={blur(entry.key)} onKeyDown={enter} /></td>
            <td className="knowledge-property-actions">
              <button type="button" className="knowledge-property-remove" disabled={!editable} onClick={() => remove(entry.key)}>删除</button>
            </td>
          </tr>
        ))}</tbody>
      </table>
      {entries.length === 0 && <p className="knowledge-hint">当前文档还没有 frontmatter 属性，可在下方新增。</p>}
      <div className="knowledge-properties-add">
        <input aria-label="新属性名" placeholder="属性名，如 aliases" value={draftKey} disabled={!editable} onChange={event => setDraftKey(event.currentTarget.value)} onKeyDown={enterAdd} />
        <input aria-label="新属性值" placeholder="属性值，多个用逗号分隔" value={draftValue} disabled={!editable} onChange={event => setDraftValue(event.currentTarget.value)} onKeyDown={enterAdd} />
        <button type="button" disabled={!editable || !draftKey.trim()} onClick={add}>添加属性</button>
      </div>
      <div className="knowledge-boundary"><AppIcon name="info" size={15} />仅更新当前文档内存内容，需通过编辑器正常保存写入磁盘。</div>
    </div>
  );
}
