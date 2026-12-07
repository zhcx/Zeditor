import { useMemo, useState } from 'react';
import { AppIcon } from '../Icons/AppIcon.tsx';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import { buildKnowledgeTree, countTreeNotes, filterKnowledgeNotes, type KnowledgeTreeNode } from '../../utils/knowledgeTree.ts';

export interface KnowledgeTreeProps {
  root?: string;
  onOpenDocument?: (path: string) => void | Promise<void>;
  filter?: string;
  tag?: string;
  renamingPath?: string | null;
  onRenameCommit?: (node: KnowledgeTreeNode, name: string) => void;
  onRenameCancel?: () => void;
  onContextMenu?: (node: KnowledgeTreeNode, event: React.MouseEvent) => void;
}

/** 与「工作区」一致的文件夹分级树：目录可展开，笔记点击即打开，支持筛选与右键操作。 */
export function KnowledgeTree({
  root,
  onOpenDocument,
  filter = '',
  tag = '',
  renamingPath,
  onRenameCommit,
  onRenameCancel,
  onContextMenu,
}: KnowledgeTreeProps) {
  const revision = useKnowledgeStore(state => state.revision);
  const storedRoot = useKnowledgeStore(state => state.activeRoot);
  const activeRoot = root?.trim() || storedRoot;
  const tree = useMemo(() => {
    void revision;
    return buildKnowledgeTree(filterKnowledgeNotes(knowledgeIndexService.all(), filter, tag), activeRoot);
  }, [revision, activeRoot, filter, tag]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const isExpanded = (node: KnowledgeTreeNode) => node.path === tree.path || expanded.has(node.path);
  const toggle = (node: KnowledgeTreeNode) => setExpanded(previous => {
    const next = new Set(previous);
    if (next.has(node.path)) next.delete(node.path); else next.add(node.path);
    return next;
  });
  const open = (path: string) => { void onOpenDocument?.(path); };
  const filtering = Boolean(filter.trim() || tag);

  const renderNode = (node: KnowledgeTreeNode, depth: number): React.ReactNode => {
    if (node.isDirectory) {
      const openState = isExpanded(node);
      return (
        <div key={node.path} role="treeitem" aria-expanded={openState}>
          <button
            type="button"
            className="explorer-row folder-row knowledge-tree-folder"
            data-depth={depth}
            onClick={() => toggle(node)}
            onContextMenu={event => onContextMenu?.(node, event)}
            title={node.path}
          >
            <span className={`explorer-chevron ${openState ? 'expanded' : ''}`} aria-hidden="true" />
            <AppIcon name={openState ? 'folderOpen' : 'folder'} size={16} className="explorer-icon" />
            <span className="explorer-name">{node.name}</span>
            <span className="explorer-count">{countTreeNotes(node)}</span>
          </button>
          {openState && (
            <div role="group" className="explorer-children">
              {node.children.length
                ? node.children.map(child => renderNode(child, depth + 1))
                : <div className="explorer-empty-state">空文件夹</div>}
            </div>
          )}
        </div>
      );
    }
    if (renamingPath === node.path) {
      return (
        <div key={node.path} role="treeitem">
          <div className="explorer-row file-row knowledge-tree-note" data-depth={depth}>
            <span className="explorer-chevron-spacer" aria-hidden="true" />
            <AppIcon name="fileText" size={16} className="explorer-icon" />
            <input
              className="knowledge-rename-input"
              autoFocus
              defaultValue={node.name}
              aria-label="重命名笔记"
              onBlur={event => onRenameCommit?.(node, event.currentTarget.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  onRenameCommit?.(node, event.currentTarget.value);
                } else if (event.key === 'Escape') {
                  event.currentTarget.value = node.name;
                  onRenameCancel?.();
                  event.currentTarget.blur();
                }
              }}
            />
          </div>
        </div>
      );
    }
    return (
      <div key={node.path} role="treeitem">
        <button
          type="button"
          className="explorer-row file-row knowledge-tree-note"
          data-depth={depth}
          onClick={() => open(node.path)}
          onContextMenu={event => onContextMenu?.(node, event)}
          title={node.path}
        >
          <span className="explorer-chevron-spacer" aria-hidden="true" />
          <AppIcon name="fileText" size={16} className="explorer-icon" />
          <span className="explorer-name">{node.name}</span>
        </button>
      </div>
    );
  };

  return (
    <div className="knowledge-tree" role="tree" aria-label="知识库文件">
      {tree.children.length
        ? tree.children.map(child => renderNode(child, 0))
        : <div className="knowledge-empty">{filtering
          ? '没有匹配的笔记，试试其它关键词或标签。'
          : '该文件夹暂无 Markdown 笔记，可在「知识库设置」中重新扫描或更换文件夹。'}</div>}
    </div>
  );
}
