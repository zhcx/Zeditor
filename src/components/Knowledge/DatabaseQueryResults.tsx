import { AppIcon } from '../Icons/AppIcon.tsx';
import type { QueryOutcome, QueryRow, TaskRow } from '../../utils/databaseQuery.ts';
import type { KnowledgeViewProps } from './knowledgeModel.ts';

interface DatabaseQueryResultsProps extends Pick<KnowledgeViewProps, 'onOpenDocument'> {
  outcome: QueryOutcome;
}

type OpenDocument = KnowledgeViewProps['onOpenDocument'];

function openNote(onOpenDocument: OpenDocument, path: string): void {
  if (onOpenDocument) void onOpenDocument(path);
}

function TaskResults({ tasks, onOpenDocument }: { tasks: TaskRow[]; onOpenDocument?: OpenDocument }) {
  return (
    <ul className="knowledge-task-list">
      {tasks.map(({ task, noteTitle }, index) => (
        <li className={task.done ? 'is-done' : ''} key={`${task.path}:${task.line}:${index}`}>
          <span className="knowledge-task-check" role="img" aria-label={task.done ? '已完成' : '未完成'}>
            <AppIcon name={task.done ? 'check' : 'listTodo'} size={16} />
          </span>
          <div className="knowledge-task-body">
            <span>{task.text}</span>
            <div className="knowledge-task-meta">
              {task.due && <time>{task.due}</time>}
              {task.tags.map(item => <span key={item}>#{item}</span>)}
              <button type="button" className="knowledge-link" onClick={() => openNote(onOpenDocument, task.path)}>{noteTitle}</button>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function ListResults({ rows, onOpenDocument }: { rows: QueryRow[]; onOpenDocument?: OpenDocument }) {
  return (
    <ul className="knowledge-query-list">
      {rows.map(row => (
        <li key={row.note.path}>
          <button type="button" className="knowledge-link" onClick={() => openNote(onOpenDocument, row.note.path)}>
            {row.values.title || row.note.title}
          </button>
        </li>
      ))}
    </ul>
  );
}

function TableResults({ fields, rows, onOpenDocument }: { fields: string[]; rows: QueryRow[]; onOpenDocument?: OpenDocument }) {
  return (
    <div className="knowledge-table-wrap">
      <table className="knowledge-table">
        <thead>
          <tr>{fields.map(field => <th key={field}>{field}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.note.path}>
              {fields.map((field, index) => (
                <td key={field}>
                  {index === 0 ? (
                    <button type="button" className="knowledge-link" onClick={() => openNote(onOpenDocument, row.note.path)}>
                      {row.values[field]}
                    </button>
                  ) : (
                    <span>{row.values[field]}</span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DatabaseQueryResults({ outcome, onOpenDocument }: DatabaseQueryResultsProps) {
  const query = outcome.query;
  if (!query) return null;
  if (query.type === 'task') return <TaskResults tasks={outcome.tasks} onOpenDocument={onOpenDocument} />;
  if (query.type === 'list') return <ListResults rows={outcome.rows} onOpenDocument={onOpenDocument} />;
  return <TableResults fields={outcome.fields} rows={outcome.rows} onOpenDocument={onOpenDocument} />;
}