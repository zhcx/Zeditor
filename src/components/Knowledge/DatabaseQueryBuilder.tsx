import { useState } from 'react';
import { AppIcon } from '../Icons/AppIcon.tsx';
import {
  buildQueryText,
  isQueryBuilderActive,
  EMPTY_QUERY_BUILDER,
  type QueryBuilderState,
} from '../../utils/databaseQuery.ts';

interface DatabaseQueryBuilderProps {
  /** 当前查询语句（由 DatabaseView 持有，作为高级模式的输入源）。 */
  value: string;
  /** 查询语句变化回调；无条件时回传空串以展示默认浏览视图。 */
  onChange: (next: string) => void;
  tags: string[];
  statuses: string[];
}

const SORT_FIELDS = [
  { value: '', label: '不排序' },
  { value: 'title', label: '标题' },
  { value: 'due', label: '截止日期' },
];

const LIMITS = [
  { value: '', label: '不限' },
  { value: '10', label: '10' },
  { value: '20', label: '20' },
  { value: '50', label: '50' },
];

/**
 * 极简查询栏：一个搜索框 + 一个「筛选」菜单。
 * 普通用户直接输入关键词即可搜索（按标题匹配）；排序、数量与高级语法收进菜单，保持界面清爽。
 */
export function DatabaseQueryBuilder({ value, onChange }: DatabaseQueryBuilderProps) {
  const [state, setState] = useState<QueryBuilderState>(EMPTY_QUERY_BUILDER);
  const [advanced, setAdvanced] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const emit = (next: QueryBuilderState) => {
    setState(next);
    onChange(isQueryBuilderActive(next) ? buildQueryText(next) : '');
  };
  const patch = (part: Partial<QueryBuilderState>) => emit({ ...state, ...part });
  const setSearch = (keyword: string) =>
    emit({ ...state, filterField: keyword.trim() ? 'title' : '', filterOperator: 'contains', filterValue: keyword });
  const clear = () => {
    setState(EMPTY_QUERY_BUILDER);
    setAdvanced(false);
    onChange('');
  };
  const active = isQueryBuilderActive(state);
  const optionCount = [state.view !== 'table', !!state.sortField, !!state.limit.trim()].filter(Boolean).length;

  return (
    <div className="knowledge-query-builder knowledge-query-builder--compact">
      <div className="knowledge-query-search">
        <AppIcon name="search" size={14} />
        <input
          type="search"
          aria-label="搜索笔记标题"
          placeholder="搜索笔记标题…"
          value={state.filterValue}
          onChange={event => setSearch(event.target.value)}
        />
      </div>
      <button
        type="button"
        className="knowledge-query-menu-toggle"
        aria-expanded={menuOpen}
        aria-label="筛选、排序与数量"
        onClick={() => setMenuOpen(open => !open)}
      >
        筛选{optionCount > 0 ? ` · ${optionCount}` : ''}
      </button>
      {active && (
        <button type="button" className="knowledge-query-clear" onClick={clear}>
          <AppIcon name="close" size={12} />清除
        </button>
      )}
      {menuOpen && (
        <div className="knowledge-query-menu" role="menu">
          <label className="knowledge-query-menu-row">
            <span>视图</span>
            <select value={state.view} onChange={event => patch({ view: event.target.value as QueryBuilderState['view'] })}>
              <option value="table">表格</option>
              <option value="list">列表</option>
              <option value="task">任务</option>
            </select>
          </label>
          <label className="knowledge-query-menu-row">
            <span>排序</span>
            <select value={state.sortField} onChange={event => patch({ sortField: event.target.value })}>
              {SORT_FIELDS.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}
            </select>
          </label>
          {state.sortField && (
            <label className="knowledge-query-menu-row">
              <span>方向</span>
              <select value={state.sortDirection} onChange={event => patch({ sortDirection: event.target.value as 'asc' | 'desc' })}>
                <option value="asc">升序</option>
                <option value="desc">降序</option>
              </select>
            </label>
          )}
          <label className="knowledge-query-menu-row">
            <span>数量</span>
            <select value={state.limit} onChange={event => patch({ limit: event.target.value })}>
              {LIMITS.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}
            </select>
          </label>
          <button
            type="button"
            className="knowledge-query-advanced-toggle"
            onClick={() => { setAdvanced(true); setMenuOpen(false); }}
          >
            高级语法
          </button>
        </div>
      )}
      {advanced && (
        <div className="knowledge-query-advanced-wrap">
          <input
            type="text"
            className="knowledge-query-advanced"
            aria-label="高级数据库查询语法"
            placeholder='TABLE title, status FROM #标签 WHERE status = "进行中" SORT due DESC LIMIT 20'
            value={value}
            onChange={event => onChange(event.target.value)}
          />
          <button type="button" className="knowledge-query-advanced-toggle" onClick={() => setAdvanced(false)}>收起</button>
        </div>
      )}
    </div>
  );
}
