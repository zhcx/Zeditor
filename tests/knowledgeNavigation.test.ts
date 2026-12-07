import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

test('知识库 Tab 使用单行横向导航，窄侧栏可横向滚动', () => {
  const css = read('src/styles/knowledge.css');
  const tabs = read('src/components/Knowledge/KnowledgeTabs.tsx');
  assert.match(css, /\.knowledge-tabs\s*\{[^}]*display:\s*flex/s);
  assert.match(css, /\.knowledge-tabs\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(css, /\.knowledge-tabs button\s*\{[^}]*height:\s*var\(--ui-control-height-md/s);
  for (const label of ['数据库', '任务', '日历', '关系图', '属性', '迁移']) assert.ok(tabs.includes(label));
});

test('知识库分区提供目录选择、新建和概览，笔记搜索并入搜索面板', () => {
  const panel = read('src/components/Knowledge/KnowledgePanel.tsx') + read('src/components/Knowledge/KnowledgeSetup.tsx');
  assert.ok(panel.includes('KnowledgeSetup'));
  assert.ok(panel.includes('KnowledgeSummary'));
  assert.ok(panel.includes('aria-label="新建笔记"'));
  assert.ok(panel.includes('aria-label="选择知识库文件夹"'));
  assert.ok(!panel.includes('KnowledgeSearch'));
  const search = read('src/components/Sidebar/DocumentSearchPanel.tsx');
  assert.ok(search.includes('filterKnowledgeNotes'));
  assert.ok(search.includes('知识库'));
  const database = read('src/components/Knowledge/DatabaseView.tsx');
  assert.ok(database.includes('toggleFavorite'));
  assert.ok(database.includes('name="star"'));
  assert.ok(read('src/components/Icons/iconGeometry.ts').includes('star:'));
});
