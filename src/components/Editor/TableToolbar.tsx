import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ColumnAlignment, TableAction } from '../../utils/markdownTable';
import { AppIcon } from '../Icons/AppIcon';
import type { IconName } from '../Icons/iconGeometry';
import { ToolbarMenu, type ToolbarMenuItem } from '../Toolbar/ToolbarMenu';

/**
 * 表格操作图标：插入 / 删除 / 移动 / 排序 / 填充五类使用一眼可辨的独立组合图形
 * （行/列条 + 加号·叉号·方向箭头·阶梯·填充柄），不再复用普通箭头以免语义冲突。
 */
const actionIcons: Record<TableAction, IconName> = {
  'row-above': 'rowInsertAbove', 'row-below': 'rowInsertBelow', 'row-delete': 'rowDelete',
  'column-left': 'columnInsertLeft', 'column-right': 'columnInsertRight', 'column-delete': 'columnDelete',
  'align-left': 'alignLeft', 'align-center': 'alignCenter', 'align-right': 'alignRight', 'align-none': 'alignNone',
  format: 'sliders', 'table-delete': 'trash',
  'sort-asc': 'sortAscending', 'sort-desc': 'sortDescending',
  'row-move-up': 'rowMoveUp', 'row-move-down': 'rowMoveDown',
  'column-move-left': 'columnMoveLeft', 'column-move-right': 'columnMoveRight',
  'fill-down': 'fillDown', 'fill-right': 'fillRight',
};

interface TableToolbarProps {
  /** 锚点：表格的视口矩形。工具栏贴在表格外侧，不覆盖表格本身。 */
  anchorLeft: number;
  anchorTop: number;
  anchorBottom: number;
  alignment: ColumnAlignment;
  columns: number;
  onAction: (action: TableAction) => void;
  onClose: () => void;
}

interface ToolbarPlacement { left: number; top: number; placement: 'above' | 'below' }

/**
 * 工具栏优先贴在表格上方，上方放不下就移到下方，两侧都紧张时退回空间更大的一侧并夹回视口。
 *
 * 尺寸必须用实测值：内容会随视口宽度换行成两行，按固定高度预留会把工具栏压到表格上
 * （正在编辑的表头行被盖住）。
 */
function placeToolbar(anchor: { left: number; top: number; bottom: number }, size: { width: number; height: number }): ToolbarPlacement {
  const gap = 12;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(size.width, viewportWidth - gap * 2);
  const above = anchor.top - size.height - gap;
  const below = anchor.bottom + gap;
  let placement: 'above' | 'below' = 'above';
  let top = above;
  if (above < gap) {
    placement = 'below';
    top = below;
  }
  if (top + size.height > viewportHeight - gap) {
    const preferAbove = above - gap >= viewportHeight - (anchor.bottom + size.height + gap);
    placement = preferAbove ? 'above' : 'below';
    top = Math.max(gap, Math.min(preferAbove ? above : below, viewportHeight - size.height - gap));
  }
  return { left: Math.max(gap, Math.min(anchor.left, viewportWidth - width - gap)), top, placement };
}

interface ToolbarEntry {
  action: TableAction;
  /** 「更多」菜单中显示的中文名称（图标按钮本体不显示文字，仅用于无障碍与菜单）。 */
  label: string;
  /** Tooltip / aria-label。 */
  title: string;
  /** 破坏性操作：以危险色区分。 */
  danger?: boolean;
}

interface AlignEntry {
  action: TableAction;
  label: string;
  title: string;
  alignment: ColumnAlignment;
}

/** 行操作：上插 / 下插 / 删行。 */
const ROW_ACTIONS: ToolbarEntry[] = [
  { action: 'row-above', label: '上方插入行', title: '在上方插入一行' },
  { action: 'row-below', label: '下方插入行', title: '在下方插入一行' },
  { action: 'row-delete', label: '删除行', title: '删除当前行', danger: true },
];

/** 列操作：左插 / 右插 / 删列。 */
const COLUMN_ACTIONS: ToolbarEntry[] = [
  { action: 'column-left', label: '左侧插入列', title: '在左侧插入一列' },
  { action: 'column-right', label: '右侧插入列', title: '在右侧插入一列' },
  { action: 'column-delete', label: '删除列', title: '删除当前列', danger: true },
];

/** 常用结构插入（中等宽度下保留的行/列插入，删除转入「更多」）。 */
const INSERT_ACTIONS: ToolbarEntry[] = [ROW_ACTIONS[0], ROW_ACTIONS[1], COLUMN_ACTIONS[0], COLUMN_ACTIONS[1]];

/** 对齐：左 / 中 / 右 / 取消自定义（带持久激活态，任何宽度下都可见）。 */
const ALIGN_ACTIONS: AlignEntry[] = [
  { action: 'align-left', label: '左对齐', title: '当前列左对齐', alignment: 'left' },
  { action: 'align-center', label: '居中对齐', title: '当前列居中', alignment: 'center' },
  { action: 'align-right', label: '右对齐', title: '当前列右对齐', alignment: 'right' },
  { action: 'align-none', label: '默认对齐', title: '取消自定义对齐', alignment: 'none' },
];

/** 高级 / 低频操作：排序、移动、填充、整理、删表（始终收入「更多」菜单，删表置底）。 */
const ADVANCED_ACTIONS: ToolbarEntry[] = [
  { action: 'sort-asc', label: '升序排序', title: '按当前列升序排序' },
  { action: 'sort-desc', label: '降序排序', title: '按当前列降序排序' },
  { action: 'row-move-up', label: '上移行', title: '将当前行上移' },
  { action: 'row-move-down', label: '下移行', title: '将当前行下移' },
  { action: 'column-move-left', label: '左移列', title: '将当前列左移' },
  { action: 'column-move-right', label: '右移列', title: '将当前列右移' },
  { action: 'fill-down', label: '向下填充', title: '沿当前列向下自动填充' },
  { action: 'fill-right', label: '向右填充', title: '沿当前行向右自动填充' },
  { action: 'format', label: '整理表格', title: '整理表格格式：按列宽补齐空格' },
  { action: 'table-delete', label: '删除整张表格', title: '删除整张表格', danger: true },
];

type LayoutMode = 'wide' | 'medium' | 'narrow';

/**
 * 以视口宽度选择布局档位（初始断点 900 / 600，按视觉验收实测调整）：
 * 宽=行+列+对齐+更多；中=常用插入+对齐+更多；窄=对齐+更多。
 * 低频动作优先收进「更多」菜单，而不是让工具栏无限换行。
 */
function computeMode(viewportWidth: number): LayoutMode {
  if (viewportWidth >= 900) return 'wide';
  if (viewportWidth >= 600) return 'medium';
  return 'narrow';
}

function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() => computeMode(window.innerWidth));
  useEffect(() => {
    const update = () => setMode(computeMode(window.innerWidth));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return mode;
}

/**
 * 光标进入表格后出现的浮动工具栏：增删行列、切换对齐、排序、移动、填充、整理。
 * 图标优先 + 响应式收纳：窄空间先把低频动作收进「更多」菜单。
 * 使用 onMouseDown 阻止默认行为，避免点击按钮时编辑器丢失焦点。
 */
export function TableToolbar({ anchorLeft, anchorTop, anchorBottom, alignment, columns, onAction, onClose }: TableToolbarProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const mode = useLayoutMode();
  // 首帧用估计尺寸定位，随后在绘制前按实测尺寸修正（内容换行会改变高度）。
  const [position, setPosition] = useState<ToolbarPlacement>(() => placeToolbar({ left: anchorLeft, top: anchorTop, bottom: anchorBottom }, { width: 620, height: 40 }));
  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const reposition = () => {
      const rect = element.getBoundingClientRect();
      const next = placeToolbar({ left: anchorLeft, top: anchorTop, bottom: anchorBottom }, { width: rect.width, height: rect.height });
      setPosition(previous => (previous.left === next.left && previous.top === next.top && previous.placement === next.placement ? previous : next));
    };
    reposition();
    // 字体或内容让工具栏换行时尺寸会再变一次，跟随它重新贴边，避免贴出视口。
    const observer = new ResizeObserver(reposition);
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchorLeft, anchorTop, anchorBottom]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const renderEntry = (entry: ToolbarEntry) => (
    <button
      key={entry.action}
      type="button"
      className={`table-toolbar-button${entry.danger ? ' is-danger' : ''}`}
      title={entry.title}
      aria-label={entry.title}
      onClick={() => onAction(entry.action)}
    >
      <AppIcon name={actionIcons[entry.action]} size={16} />
    </button>
  );

  const renderAlign = (entry: AlignEntry) => {
    const active = alignment === entry.alignment;
    return (
      <button
        key={entry.action}
        type="button"
        className={`table-toolbar-button align-${entry.alignment}`}
        data-active={active}
        aria-pressed={active}
        title={entry.title}
        aria-label={entry.title}
        onClick={() => onAction(entry.action)}
      >
        <AppIcon name={actionIcons[entry.action]} size={16} />
      </button>
    );
  };

  const toMenuItem = (entry: ToolbarEntry): ToolbarMenuItem => ({
    label: entry.label,
    icon: actionIcons[entry.action],
    action: () => onAction(entry.action),
    danger: entry.danger,
  });

  // 「更多」菜单内容随档位变化：窄档把行/列结构与删除也收进来，删表始终置底。
  const moreEntries: ToolbarEntry[] = mode === 'wide'
    ? ADVANCED_ACTIONS
    : mode === 'medium'
      ? [ROW_ACTIONS[2], COLUMN_ACTIONS[2], ...ADVANCED_ACTIONS]
      : [...ROW_ACTIONS, ...COLUMN_ACTIONS, ...ADVANCED_ACTIONS];
  const moreItems: ToolbarMenuItem[] = moreEntries.map(toMenuItem);

  return (
    <div
      ref={rootRef}
      className="table-toolbar"
      role="toolbar"
      aria-label="表格操作"
      data-mode={mode}
      data-placement={position.placement}
      style={{ left: position.left, top: position.top }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <span className="table-toolbar-size">{columns} 列</span>
      {mode === 'wide' && (
        <>
          <div className="table-toolbar-group">{ROW_ACTIONS.map(renderEntry)}</div>
          <div className="table-toolbar-group">{COLUMN_ACTIONS.map(renderEntry)}</div>
        </>
      )}
      {mode === 'medium' && (
        <div className="table-toolbar-group">{INSERT_ACTIONS.map(renderEntry)}</div>
      )}
      <div className="table-toolbar-group">
        {ALIGN_ACTIONS.map(renderAlign)}
      </div>
      <ToolbarMenu icon="more" title="更多表格操作" items={moreItems} />
      {mode === 'wide' && (
        <span className="table-toolbar-hint">Tab 切换单元格 · Enter 新增一行</span>
      )}
    </div>
  );
}