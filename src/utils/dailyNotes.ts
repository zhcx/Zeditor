/**
 * dailyNotes — 每日笔记（Daily Notes）路径模板、任务顺延与内容生成纯函数。
 *
 * 不依赖 DOM，可直接由 node:test 测试。
 */

export interface DailyNoteSettings {
  /** 相对于知识库根目录的存放子目录，默认 `daily`。 */
  folder: string;
  /** 文件名/子路径格式，支持 `YYYY` / `MM` / `DD` 占位符，默认 `YYYY-MM-DD`。 */
  path_format: string;
  /** 自定义模板正文（留空使用内置日记模板），支持 `{{date}}` / `{{weekday}}` / `{{tasks}}`。 */
  template_content: string;
  /** 创建今日日记时是否自动把最近一篇历史日记中未完成的 `- [ ]` 任务顺延过来。 */
  rollover_tasks: boolean;
}

export const DEFAULT_DAILY_NOTE_SETTINGS: DailyNoteSettings = {
  folder: 'daily',
  path_format: 'YYYY-MM-DD',
  template_content: '',
  rollover_tasks: true,
};

export function normalizeDailyNoteSettings(raw?: Partial<DailyNoteSettings> | null): DailyNoteSettings {
  return {
    folder: typeof raw?.folder === 'string' && raw.folder.trim() ? raw.folder.trim() : DEFAULT_DAILY_NOTE_SETTINGS.folder,
    path_format: typeof raw?.path_format === 'string' && raw.path_format.trim() ? raw.path_format.trim() : DEFAULT_DAILY_NOTE_SETTINGS.path_format,
    template_content: typeof raw?.template_content === 'string' ? raw.template_content : '',
    rollover_tasks: raw?.rollover_tasks !== false,
  };
}

export function todayIsoDate(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** 校验并格式化每日笔记的完整路径，阻断 `..` 路径穿越。 */
export function formatDailyNotePath(
  root: string,
  date: string,
  config?: Partial<DailyNoteSettings> | null,
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new Error('日记日期无效');
  }
  const [year, month, day] = date.split('-');
  const resolved = normalizeDailyNoteSettings(config);
  const sanitizeRel = (value: string) =>
    value
      .replace(/\\/g, '/')
      .split('/')
      .filter((segment) => segment && segment !== '.' && segment !== '..')
      .map((segment) => segment.replace(/[<>:"|?*]/g, '-'))
      .join('/');

  const folder = sanitizeRel(resolved.folder) || 'daily';
  const formattedName = sanitizeRel(
    resolved.path_format
      .replace(/YYYY/g, year)
      .replace(/MM/g, month)
      .replace(/DD/g, day),
  ) || date;

  const suffix = /\.md$/i.test(formattedName) ? formattedName : `${formattedName}.md`;
  return `${root.replace(/[\\/]+$/, '')}/${folder}/${suffix}`;
}

/** 提取文档中所有未完成且非空的 `- [ ] 任务` 行（跳过围栏代码块）。 */
export function extractUnfinishedTasks(source: string): string[] {
  const lines = source.split(/\r?\n/);
  const result: string[] = [];
  let fence: string | null = null;

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence) continue;
    const match = /^(\s*[-*+]\s+\[\s\]\s+)(.+)$/.exec(line);
    if (match && match[2].trim()) {
      result.push(`- [ ] ${match[2].trim()}`);
    }
  }
  return result;
}

/** 从路径中提取 `YYYY-MM-DD` 日期（若存在），用于查找最近一篇前序日记。 */
export function extractDateFromPath(path: string): string | null {
  const match = /(\d{4}-\d{2}-\d{2})/.exec(path.replace(/\\/g, '/'));
  return match ? match[1] : null;
}

export function buildDailyNoteContent(
  date: string,
  config?: Partial<DailyNoteSettings> | null,
  carriedTasks: readonly string[] = [],
): string {
  const resolved = normalizeDailyNoteSettings(config);
  const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
  const tasksBlock = carriedTasks.length > 0 ? carriedTasks.join('\n') : '- [ ] ';

  if (resolved.template_content.trim()) {
    return resolved.template_content
      .replace(/\{\{date\}\}/gi, date)
      .replace(/\{\{weekday\}\}/gi, weekday)
      .replace(/\{\{tasks\}\}/gi, tasksBlock);
  }

  const rolloverSection = carriedTasks.length > 0
    ? `\n## 未完成顺延\n\n${carriedTasks.join('\n')}\n`
    : '';

  return `# ${date} ${weekday}\n${rolloverSection}\n## 今日重点\n\n- [ ] \n\n## 记录\n\n## 明日计划\n\n- [ ] \n`;
}
