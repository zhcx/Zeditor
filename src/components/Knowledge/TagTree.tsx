import { useMemo, useState } from 'react';
import { AppIcon } from '../Icons/AppIcon.tsx';
import { knowledgeIndexService } from '../../services/knowledgeIndex.ts';
import { renameTagAcrossKnowledge } from '../../services/tagRename.ts';
import { useKnowledgeStore } from '../../stores/knowledgeStore.ts';
import { useAppStore } from '../../stores/appStore.ts';
import { buildTagTree, type TagTreeNode } from '../../utils/nestedTags.ts';

export interface TagTreeProps {
  selectedTag: string;
  onSelectTag: (tag: string) => void;
}

/** 知识库层级标签树（支持 `#父/子` 折叠展示、点击筛选与全局原子重命名）。 */
export function TagTree({ selectedTag, onSelectTag }: TagTreeProps) {
  const revision = useKnowledgeStore((state) => state.revision);
  const bumpRevision = useKnowledgeStore((state) => state.bumpRevision);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [sectionOpen, setSectionOpen] = useState(false);
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tree = useMemo(() => {
    void revision;
    return buildTagTree(knowledgeIndexService.all());
  }, [revision]);

  if (tree.length === 0) return null;

  const toggleExpand = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const startRename = (fullPath: string) => {
    setError(null);
    setRenamingTag(fullPath);
    setRenameDraft(fullPath);
  };

  const commitRename = async () => {
    if (!renamingTag || busy) return;
    const oldTag = renamingTag;
    const nextTag = renameDraft.trim();
    if (!nextTag || nextTag === oldTag) {
      setRenamingTag(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await renameTagAcrossKnowledge(oldTag, nextTag, {
        onFileUpdated: (path, content) => {
          const store = useAppStore.getState();
          const matchedTab = store.tabs.find((tab) => tab.path === path);
          if (matchedTab && matchedTab.id === store.activeTabId) {
            store.setContent(content);
          }
        },
      });
      bumpRevision();
      if (selectedTag === oldTag || selectedTag.startsWith(`${oldTag}/`)) {
        onSelectTag(result.newTag);
      }
      setRenamingTag(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const renderNode = (node: TagTreeNode, depth: number): React.ReactNode => {
    const hasChildren = node.children.length > 0;
    const isOpen = expanded.has(node.fullPath);
    const isSelected = selectedTag === node.fullPath;
    const isRenaming = renamingTag === node.fullPath;

    return (
      <div key={node.fullPath} role="treeitem" aria-expanded={hasChildren ? isOpen : undefined}>
        <div
          className={`tag-tree-row${isSelected ? ' is-selected' : ''}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
        >
          {hasChildren ? (
            <button
              type="button"
              className="tag-tree-chevron"
              aria-label={isOpen ? `折叠 ${node.name}` : `展开 ${node.name}`}
              onClick={() => toggleExpand(node.fullPath)}
            >
              <AppIcon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} />
            </button>
          ) : (
            <span className="tag-tree-spacer" aria-hidden="true" />
          )}

          {isRenaming ? (
            <input
              className="tag-tree-rename-input"
              aria-label={`重命名标签 ${node.fullPath}`}
              value={renameDraft}
              disabled={busy}
              autoFocus
              onChange={(event) => setRenameDraft(event.target.value)}
              onBlur={() => void commitRename()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void commitRename();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setRenamingTag(null);
                }
              }}
            />
          ) : (
            <>
              <button
                type="button"
                className="tag-tree-label"
                title={`#${node.fullPath}（${node.totalCount} 篇）`}
                onClick={() => onSelectTag(isSelected ? '' : node.fullPath)}
              >
                <span className="tag-tree-hash">#</span>
                <span className="tag-tree-name">{node.name}</span>
                <span className="tag-tree-count">{node.totalCount}</span>
              </button>
              <button
                type="button"
                className="tag-tree-edit"
                title={`全局重命名 #${node.fullPath}`}
                aria-label={`重命名标签 #${node.fullPath}`}
                onClick={() => startRename(node.fullPath)}
              >
                <AppIcon name="pen" size={12} />
              </button>
            </>
          )}
        </div>
        {hasChildren && isOpen && (
          <div role="group">
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="tag-tree-section">
      <button
        type="button"
        className="tag-tree-toggle"
        aria-expanded={sectionOpen}
        onClick={() => setSectionOpen((open) => !open)}
      >
        <AppIcon name={sectionOpen ? 'chevronDown' : 'chevronRight'} size={12} />
        <span>标签层级</span>
        <span className="tag-tree-summary">{tree.length}</span>
      </button>
      {error && <div className="tag-tree-error" role="alert">{error}</div>}
      {sectionOpen && (
        <div className="tag-tree" role="tree" aria-label="嵌套标签树">
          {tree.map((node) => renderNode(node, 0))}
        </div>
      )}
    </div>
  );
}
