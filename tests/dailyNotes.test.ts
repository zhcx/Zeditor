import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyNoteContent,
  extractDateFromPath,
  extractUnfinishedTasks,
  formatDailyNotePath,
} from '../src/utils/dailyNotes.ts';

test('formatDailyNotePath 支持子目录占位符并阻断路径穿越', () => {
  assert.equal(
    formatDailyNotePath('/vault', '2026-12-30', { folder: 'journal', path_format: 'YYYY/MM/YYYY-MM-DD' }),
    '/vault/journal/2026/12/2026-12-30.md',
  );
  assert.equal(
    formatDailyNotePath('/vault', '2026-12-30', { folder: '../escape', path_format: '../../YYYY-MM-DD' }),
    '/vault/escape/2026-12-30.md',
  );
  assert.throws(() => formatDailyNotePath('/vault', 'not-a-date'), /日记日期无效/);
});

test('extractUnfinishedTasks 仅提取代码块之外的未完成待办', () => {
  const src = [
    '# 2026-12-29',
    '- [x] 已完成任务',
    '- [ ] 未完成任务一',
    '- [ ] ',
    '```md',
    '- [ ] 代码块中的示例不应顺延',
    '```',
    '  * [ ] 未完成任务二',
  ].join('\n');
  assert.deepEqual(extractUnfinishedTasks(src), [
    '- [ ] 未完成任务一',
    '- [ ] 未完成任务二',
  ]);
});

test('buildDailyNoteContent 支持自定义模板与未完成任务顺延区块', () => {
  const defaultWithRollover = buildDailyNoteContent('2026-12-30', null, ['- [ ] 完成 PR-3']);
  assert.match(defaultWithRollover, /## 未完成顺延/);
  assert.match(defaultWithRollover, /- \[ \] 完成 PR-3/);

  const custom = buildDailyNoteContent(
    '2026-12-30',
    { template_content: '# 日记 {{date}} ({{weekday}})\n\n{{tasks}}' },
    ['- [ ] 复盘'],
  );
  assert.match(custom, /# 日记 2026-12-30/);
  assert.match(custom, /- \[ \] 复盘/);
  assert.equal(extractDateFromPath('/vault/daily/2026/12/2026-12-29.md'), '2026-12-29');
});
