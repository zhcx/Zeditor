import { invoke } from '@tauri-apps/api/core';
import { knowledgeIndexService } from './knowledgeIndex.ts';
import {
  buildDailyNoteContent,
  extractDateFromPath,
  extractUnfinishedTasks,
  formatDailyNotePath,
  normalizeDailyNoteSettings,
  todayIsoDate,
  type DailyNoteSettings,
} from '../utils/dailyNotes.ts';

interface TextDocument { content: string; encoding: string; fileVersion?: { size: number; sha256: string } | null }
interface CheckedSave { status: 'saved' | 'conflict'; fileVersion?: { size: number; sha256: string } | null; current?: TextDocument | null }
type Invoker = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export async function toggleMarkdownTask(path: string, lineNumber: number, done: boolean, invoker: Invoker = invoke as Invoker): Promise<{ content: string; fileVersion?: { size: number; sha256: string } | null }> {
  const document = await invoker<TextDocument>('read_text_document', { path });
  const lines = document.content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const index = lineNumber - 1;
  const line = lines[index];
  if (!line || !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(line)) throw new Error('这一行不是可切换的任务');
  lines[index] = line.replace(/^(\s*[-*+]\s+\[)[ xX](\]\s+)/, `$1${done ? 'x' : ' '}$2`);
  const content = lines.join('');
  const result = await invoker<CheckedSave>('save_file_content_checked', {
    path,
    content,
    encoding: document.encoding,
    expectedVersion: document.fileVersion ?? null,
  });
  if (result.status !== 'saved') throw new Error('文件已被外部修改，任务未保存。请刷新后重试。');
  knowledgeIndexService.upsert(path, content);
  return { content, fileVersion: result.fileVersion ?? null };
}

export async function createKnowledgeNote(root: string, title: string, invoker: Invoker = invoke as Invoker): Promise<{ path: string; created: boolean }> {
  const safeTitle = [...title.trim()].map(character => character.charCodeAt(0) < 32 ? '-' : character).join('')
    .replace(/[<>:"/\\|?*]/g, '-').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') || '未命名笔记';
  const path = `${root.replace(/[\\/]+$/, '')}/${safeTitle}.md`;
  const content = `# ${safeTitle}\n\n`;
  await invoker('read_folder', { path: root }).catch(() => []);
  const created = await invoker<boolean>('create_file_exclusive', { path, content });
  if (!created) throw new Error('同名笔记已存在，未覆盖。');
  knowledgeIndexService.upsert(path, content);
  return { path, created };
}

export async function createDailyNote(
  root: string,
  date: string,
  invoker: Invoker = invoke as Invoker,
  options?: Partial<DailyNoteSettings> | null,
): Promise<{ path: string; created: boolean; carriedCount?: number }> {
  const settings = normalizeDailyNoteSettings(options);
  const path = formatDailyNotePath(root, date, settings);
  try {
    await invoker<TextDocument>('read_text_document', { path });
    return { path, created: false, carriedCount: 0 };
  } catch { /* 不存在时创建 */ }

  let carriedTasks: string[] = [];
  if (options && settings.rollover_tasks) {
    const folderPrefix = `${root.replace(/[\\/]+$/, '').replace(/\\/g, '/')}/${settings.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/`.toLowerCase();
    const priorNotes = knowledgeIndexService
      .all()
      .map((note) => ({ note, noteDate: extractDateFromPath(note.path) }))
      .filter((entry): entry is { note: ReturnType<typeof knowledgeIndexService.all>[number]; noteDate: string } =>
        Boolean(entry.noteDate && entry.noteDate < date && entry.note.path.replace(/\\/g, '/').toLowerCase().startsWith(folderPrefix)))
      .sort((a, b) => b.noteDate.localeCompare(a.noteDate));
    const latestPrior = priorNotes[0];
    if (latestPrior) {
      try {
        const priorDoc = await invoker<TextDocument>('read_text_document', { path: latestPrior.note.path });
        carriedTasks = extractUnfinishedTasks(priorDoc.content);
      } catch { /* 读取前日日记失败不阻断新建今日日记 */ }
    }
  }

  const content = buildDailyNoteContent(date, settings, carriedTasks);
  await invoker('read_folder', { path: root }).catch(() => []);
  const created = await invoker<boolean>('create_file_exclusive', { path, content });
  if (!created) return { path, created: false, carriedCount: 0 };
  knowledgeIndexService.upsert(path, content);
  return { path, created: true, carriedCount: carriedTasks.length };
}

export { todayIsoDate };
