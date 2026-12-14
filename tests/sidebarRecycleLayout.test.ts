import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('回收站与恢复入口位于资源管理器分区末尾并使用一致的标题样式', () => {
  const sidebar = read('src/components/Sidebar/Sidebar.tsx');
  const styles = read('src/styles/main.css');

  const timelineIndex = sidebar.indexOf('className="explorer-section timeline-section"');
  const recycleIndex = sidebar.indexOf('className="explorer-section recycle-section"');
  assert.ok(timelineIndex > 0, '时间线分区存在');
  assert.ok(recycleIndex > timelineIndex, '回收站分区位于时间线之后，即资源管理器末尾');

  // 回收站不再作为 tree 的首个游离按钮存在
  const treeStart = sidebar.indexOf('className="vscode-explorer-tree"');
  assert.doesNotMatch(
    sidebar.slice(treeStart, treeStart + 200),
    /isTauriRuntime\(\) && <button className="explorer-section-heading"/,
    '回收站入口不再是资源管理器首个元素',
  );

  assert.match(
    sidebar,
    /className="explorer-section recycle-section">[\s\S]*?name="trash"[\s\S]*?回收站与恢复[\s\S]*?name="chevronRight"[\s\S]{0,60}?className="recycle-open-hint"/,
    '回收站分区使用 trash 图标与末尾打开提示，结构与其它分区一致',
  );

  assert.match(styles, /\.vscode-explorer \.explorer-section\.recycle-section\s*{[\s\S]*margin-top:\s*7px/);
  assert.match(styles, /\.recycle-open-hint\s*{[\s\S]*margin-left:\s*auto/);
});
