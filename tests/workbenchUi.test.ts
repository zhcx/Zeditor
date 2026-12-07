import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

test('知识库作为资源管理器内的文件夹树分区，管理动作收敛到设置', () => {
  const panel = read('src/components/Knowledge/KnowledgePanel.tsx');
  assert.match(panel, /knowledge-section-toggle/);
  assert.match(panel, /aria-expanded=\{!collapsed\}/);
  assert.match(panel, /<KnowledgeTree\b/);
  assert.match(panel, /setSettingsTab\('knowledge'\)/);
  assert.ok(!panel.includes('KnowledgeSummary'));
  assert.ok(!panel.includes('KnowledgeTabs'));
  assert.ok(!panel.includes('KnowledgeSearch'));
  const tree = read('src/components/Knowledge/KnowledgeTree.tsx');
  assert.match(tree, /explorer-row folder-row/);
  assert.match(tree, /aria-expanded=\{openState\}/);
  const search = read('src/components/Sidebar/DocumentSearchPanel.tsx');
  assert.match(search, /filterKnowledgeNotes/);
  assert.match(search, /knowledge-search-result/);
  const activity = read('src/components/ActivityBar/ActivityBar.tsx');
  assert.ok(!activity.includes("'knowledge'"));
  const sidebar = read('src/components/Sidebar/Sidebar.tsx');
  assert.ok(!sidebar.includes("'knowledge'"));
  assert.ok(sidebar.includes('<KnowledgePanel'));
});

test('知识库工具栏分组且窄容器下筛选组独占一行', () => {
  const css = read('src/styles/knowledge.css');
  const database = read('src/components/Knowledge/DatabaseView.tsx');
  assert.match(css, /\.knowledge-toolbar-filters\s*\{/);
  assert.match(css, /\.knowledge-toolbar-actions\s*\{[^}]*margin-left:\s*auto/s);
  assert.match(css, /@container \(max-width: 420px\)/);
  assert.match(database, /knowledge-toolbar-filters/);
  assert.match(database, /knowledge-toolbar-actions/);
});

test('审阅侧栏与资源管理器一致贴齐顶部菜单栏', () => {
  const css = read('src/styles/workbench.css');
  assert.match(css, /\.sidebar\.review-panel\s*\{[^}]*padding:\s*0/);
  assert.match(css, /\.review-panel > \.sidebar-surface\s*\{[^}]*border:\s*0/);
});

test('设置分类在图标模式和无障碍树中都有可读名称', () => {
  const settings = read('src/components/Settings/SettingsPanel.tsx');
  assert.match(settings, /role="dialog"/);
  assert.match(settings, /aria-modal="true"/);
  assert.match(settings, /aria-labelledby="settings-title"/);
  assert.match(settings, /id="settings-title"/);
  assert.match(settings, /aria-label=\{tab\.label\}/);
  assert.match(settings, /aria-current=\{activeTab === tab\.id \? 'page' : undefined\}/);
});

test('设置导航可独立滚动，短窗口不会裁掉分类', () => {
  const css = read('src/styles/comfort.css');
  assert.match(css, /\.settings-navigation \.settings-tabs\s*\{[^}]*min-height:\s*0/s);
  assert.match(css, /\.settings-navigation \.settings-tabs\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.settings-navigation \.settings-tabs\s*\{[^}]*overscroll-behavior:\s*contain/s);
});

test('状态栏 AI 菜单随主题变化而非固定暗色', () => {
  const css = read('src/styles/workbench.css');
  const menu = css.match(/\.status-ai-menu \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(menu, /var\(--ui-bg-overlay\)/);
  assert.match(menu, /var\(--ui-border-strong\)/);
  assert.doesNotMatch(menu, /#[0-9a-f]{3,8}\b|rgba?\(/i);
});

test('状态栏显示实时光标行列且订阅可安全释放', () => {
  const status = read('src/components/StatusBar/StatusBar.tsx');
  assert.match(status, /onSelectionChange\?\.\(updateCursor\)/);
  assert.match(status, /status-cursor/);
  assert.match(status, /cursor\.line.*cursor\.column/);
  assert.match(read('src/types/editor.ts'), /onSelectionChange\?/);
});

test('非活动标签关闭按钮不进入 Tab 顺序，沉浸 Esc 不抢占弹窗', () => {
  const tabs = read('src/components/TabsBar/TabsBar.tsx');
  assert.match(tabs, /tabIndex=\{tab\.id === activeTabId \? 0 : -1\}/);
  const app = read('src/App.tsx');
  assert.match(app, /event\.defaultPrevented/);
  assert.match(app, /querySelector\('\[role="dialog"\]/);
});

test('AI 输入框高度支持键盘调整', () => {
  const chat = read('src/components/Chatbot/AIChatbotPanel.tsx');
  assert.match(chat, /aria-valuemin=\{72\}/);
  assert.match(chat, /aria-valuemax=\{280\}/);
  assert.match(chat, /\['ArrowUp', 'ArrowDown', 'Home', 'End'\]/);
  assert.match(chat, /aria-label="上传附件"/);
  assert.match(chat, /aria-label=\{linkedDocument \? '取消关联文档' : '关联当前文档'\}/);
});

test('关键模态框共用焦点圈定、Esc 与焦点恢复', () => {
  const hook = read('src/hooks/useModalFocus.ts');
  assert.match(hook, /event\.key === 'Escape'/);
  assert.match(hook, /event\.key !== 'Tab'/);
  assert.match(hook, /previous\?\.isConnected/);
  for (const path of [
    'src/components/Settings/SettingsPanel.tsx',
    'src/components/Sidebar/LocalHistoryPanel.tsx',
    'src/components/Recovery/RecoveryDialog.tsx',
    'src/components/FileConflict/FileConflictDialog.tsx',
  ]) assert.match(read(path), /useModalFocus/);
});

test('功能菜单在视口内滚动且子菜单不被裁剪', () => {
  const menu = read('src/components/MenuBar/MenuBar.tsx');
  const css = read('src/styles/main.css');
  assert.match(menu, /className="menu-scroll"/);
  assert.match(menu, /dropdown\.style\.left/);
  assert.match(menu, /dropdown\.style\.top/);
  assert.match(css, /\.menu-scroll\s*\{[^}]*max-height:/s);
  assert.match(css, /\.menu-scroll\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.submenu-dropdown\s*\{[^}]*position:\s*fixed/s);
});

test('功能菜单按任务归并且导出入口不重复', () => {
  const menu = read('src/components/MenuBar/MenuBar.tsx');
  for (const label of ['编辑', '插入', '文档与 AI', '表格操作', '视图', '知识库', '主题', '语言']) {
    assert.ok(menu.includes(`label: t('${label}', language)`), `${label} 分组入口缺失`);
  }
  assert.equal((menu.match(/label: t\('导出为 HTML'/g) || []).length, 1);
  assert.match(menu, /find\(\(item\) => item\.label === t\('导出', language\)\)/);
  for (const shortcut of ['Ctrl+J', 'Ctrl+Shift+K', 'Ctrl+Alt+M', 'F11']) assert.match(menu, new RegExp(shortcut.replace(/\+/g, '\\+')));
});
