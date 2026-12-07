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

const FILTER_FIELDS = [
  { value: '', label: '不筛选' },
  { value: 'status', label: '状态' },
  { value: 'tags', label: '标签' },
  { value: 'title', label: '标题' },
  { value: 'due', label: '截止日期' },
];

const SORT_FIELDS = [
  { value: '', label: '不排序' },
  { value: 'due', label: '截止日期' },
  { value: 'title', label: '标题' },
  { value: 'status', label: '状态' },
];

/** 可视化查询构建器：用下拉选择代替手写查询语法，并保留「高级语法」输入。 */
export function DatabaseQueryBuilder({ value, onChange, tags, statuses }: DatabaseQueryBuilderProps) {
  const [state, setState] = useState<QueryBuilderState>(EMPTY_QUERY_BUILDER);
  const [advanced, setAdvanced] = useState(false);

  const emit = (next: QueryBuilderState) => {
    setState(next);
    onChange(isQueryBuilderActive(next) ? buildQueryText(next) : '');
  };
  const patch = (part: Partial<QueryBuilderState>) => emit({ ...state, ...part });
  const clear = () => {
    setState(EMPTY_QUERY_BUILDER);
    setAdvanced(false);
    onChange('');
  };
  const toggleAdvanced = () => {
    const next = !advanced;
    setAdvanced(next);
    if (!next) onChange(isQueryBuilderActive(state) ? buildQueryText(state) : '');
  };
  const filterValueOptions = state.filterField === 'status' ? statuses : state.filterField === 'tags' ? tags : null;

  return (
    <div className="knowledge-query-builder">
      <div className="knowledge-query-builder-head">
        <span className="knowledge-query-builder-title">
          <AppIcon name="database" size={14} />查询笔记
        </span>
        <span className="knowledge-query-builder-links">
          <button type="button" className="knowledge-query-toggle" aria-pressed={advanced} onClick={toggleAdvanced}>
            {advanced ? '简单模式' : '高级语法'}
          </button>
          <button type="button" className="knowledge-query-clear" onClick={clear}>
            <AppIcon name="close" size={12} />清除
          </button>
        </span>
      </div>
      {advanced ? (
        <input
          type="text"
          className="knowledge-query-advanced"
          aria-label="高级数据库查询语法"
          placeholder='TABLE title, status FROM #标签 WHERE status = "进行中" SORT due DESC LIMIT 20'
          value={value}
          onChange={event => onChange(event.target.value)}
        />
      ) : (
        <div className="knowledge-query-rows">
          <label className="knowledge-query-field">
            <span>视图</span>
            <select value={state.view} onChange={event => patch({ view: event.target.value as QueryBuilderState['view'] })}>
              <option value="table">表格</option>
              <option value="list">列表</option>
              <option value="task">任务</option>
            </select>
          </label>
          <label className="knowledge-query-field">
            <span>范围</span>
            <select value={state.scope} onChange={event => patch({ scope: event.target.value as QueryBuilderState['scope'], scopeValue: '' })}>
              <option value="all">全部笔记</option>
              <option value="tag">按标签</option>
              <option value="folder">按文件夹</option>
            </select>
          </label>
          {state.scope === 'tag' && (
            <label className="knowledge-query-field">
              <span>标签</span>
              <select value={state.scopeValue} onChange={event => patch({ scopeValue: event.target.value })}>
                <option value="">选择标签</option>
                {tags.map(item => <option value={item} key={item}>#{item}</option>)}
              </select>
            </label>
          )}
          {state.scope === 'folder' && (
            <label className="knowledge-query-field">
              <span>文件夹</span>
              <input type="text" placeholder="路径关键字，如 日记/2026" value={state.scopeValue} onChange={event => patch({ scopeValue: event.target.value })} />
            </label>
          )}
          <label className="knowledge-query-field">
            <span>筛选</span>
            <select value={state.filterField} onChange={event => patch({ filterField: event.target.value, filterValue: '' })}>
              {FILTER_FIELDS.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}
            </select>
          </label>
          {state.filterField && (
            <label className="knowledge-query-field">
              <span>条件</span>
              <select value={state.filterOperator} onChange={event => patch({ filterOperator: event.target.value as QueryBuilderState['filterOperator'] })}>
                <option value="contains">包含</option>
                <option value="=">等于</option>
                <option value="!=">不等于</option>
              </select>
            </label>
          )}
          {state.filterField && (
            <label className="knowledge-query-field">
              <span>值</span>
              {filterValueOptions ? (
                <select value={state.filterValue} onChange={event => patch({ filterValue: event.target.value })}>
                  <option value="">选择值</option>
                  {filterValueOptions.map(item => <option value={item} key={item}>{item}</option>)}
                </select>
              ) : (
                <input type="text" placeholder="输入关键字" value={state.filterValue} onChange={event => patch({ filterValue: event.target.value })} />
              )}
            </label>
          )}
          <label className="knowledge-query-field">
            <span>排序</span>
            <select value={state.sortField} onChange={event => patch({ sortField: event.target.value })}>
              {SORT_FIELDS.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}
            </select>
          </label>
          {state.sortField && (
            <label className="knowledge-query-field">
              <span>方向</span>
              <select value={state.sortDirection} onChange={event => patch({ sortDirection: event.target.value as 'asc' | 'desc' })}>
                <option value="asc">升序</option>
                <option value="desc">降序</option>
              </select>
            </label>
          )}
          <label className="knowledge-query-field knowledge-query-field-narrow">
            <span>数量</span>
            <input type="number" min={1} placeholder="不限" value={state.limit} onChange={event => patch({ limit: event.target.value })} />
          </label>
        </div>
      )}
      <p className="knowledge-query-hint">选择条件后自动筛选笔记，留空显示全部；点「高级语法」可直接输入查询语句。</p>
    </div>
  );
}
