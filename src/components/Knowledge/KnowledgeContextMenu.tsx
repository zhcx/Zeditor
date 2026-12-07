import { useEffect, useRef } from 'react';
import type { KnowledgeTreeNode } from '../../utils/knowledgeTree.ts';

export interface KnowledgeContextMenuState {
  x: number;
  y: number;
  node: KnowledgeTreeNode;
}

interface Props {
  state: KnowledgeContextMenuState;
  onClose: () => void;
  onCreateNote: (node: KnowledgeTreeNode) => void;
  onRename: (node: KnowledgeTreeNode) => void;
  onDelete: (node: KnowledgeTreeNode) => void;
  onReveal: (node: KnowledgeTreeNode) => void;
  onCopyPath: (node: KnowledgeTreeNode) => void;
}

export function KnowledgeContextMenu({ state, onClose, onCreateNote, onRename, onDelete, onReveal, onCopyPath }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const { node, x, y } = state;

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [onClose]);

  useEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
  }, [x, y]);

  const run = (action: (node: KnowledgeTreeNode) => void) => () => { onClose(); action(node); };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`${node.name} 操作`}
      className="context-menu knowledge-context-menu"
    >
      {node.isDirectory && (
        <button type="button" role="menuitem" className="context-menu-item" onClick={run(onCreateNote)}>新建笔记</button>
      )}
      {!node.isDirectory && (
        <>
          <button type="button" role="menuitem" className="context-menu-item" onClick={run(onRename)}>重命名</button>
          <button type="button" role="menuitem" className="context-menu-item" onClick={run(onDelete)}>删除</button>
          <div className="context-menu-divider" />
        </>
      )}
      <button type="button" role="menuitem" className="context-menu-item" onClick={run(onReveal)}>在文件管理器中显示</button>
      <button type="button" role="menuitem" className="context-menu-item" onClick={run(onCopyPath)}>复制路径</button>
    </div>
  );
}
