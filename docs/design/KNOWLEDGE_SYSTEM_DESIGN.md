# Zeditor 知识系统设计（Knowledge System）

> 实现以 `docs/reviews/2026-12-06-phase6-knowledge.md` 为准；本文是设计契约汇总。

## 1. 总览

知识管理闭环 = WikiLink/反链 + 知识图谱（全局/局部）+ Frontmatter 属性 + Database 基础查询 + 日历/任务。数据源为内存 `MetadataIndex`（`src/utils/metadataIndex.ts`，纯内存、重启重扫、`MAX_SCAN_FILES=3000`）。

## 2. WikiLink 与反向链接

- **解析** `src/utils/wikiLinks.ts`：`WIKI_LINK_PATTERN = /\[\[([^[\\\]\r\n]+?)\]\]/g`；`parseWikiLink` 支持 `[[笔记]]`/`|别名`/`#标题`/`^块id`/`[[#标题]]`。
- **补全** `wikiCompletionProvider.ts`（Monaco markdown 触发字符 `[`）+ 模糊打分（精确 0/前缀 1/包含 2）。
- **打开** `resolve_wiki_link`（Rust，文档目录→工作区根→同名递归，预算 entry 30000/根 3000，30s TTL 缓存）。
- **反链** `BacklinksSection`（内存索引优先，fallback `find_wiki_backlinks` Rust，排除自身/代码块，>2MB 跳过）。
- **★引用同步（阶段 6 P0）** `update_wiki_references`（Rust）：重命名/移动后批量改写 `[[旧目标]]→[[新目标]]`，保留 `#锚点`/`|别名`；镜像 `markdown_wiki_links` 可见性状态机（代码块/行内代码/转义不改写）；同目录改名改写 basename + 路径链接，跨目录移动只改写 basename 链接（路径链接跳过并计数）；dry-run（`apply=false`）预览计数 → 确认弹窗 → apply 落盘（`write_utf8_text_file` 原子写）；前端 `Sidebar.commitRename` 接入 + 更新打开标签 path 激活索引同步。

## 3. 知识图谱

- **全局图谱** `GraphView`（圆环布局 `circularLayout`）：节点 = 全部笔记，边 = WikiLink（去重）。
- **局部图谱**（阶段 6c）：当前文档为中心，`neighborhoodIds`（BFS 1–2 跳）+ `radialLayout`（根中心、环分层）。
- **交互** `useGraphViewport`（滚轮缩放 0.25–4 朝指针、pointer capture 拖动平移、1:1 重置）；悬停高亮邻接、单击选中、双击/Enter 打开、标签过滤、标题搜索、键盘可达。
- **布局纯函数** `src/utils/graphLayout.ts`（`buildAdjacency`/`neighborhoodIds`/`circularLayout`/`radialLayout`/`filterGraph`）。
- 数据源 `knowledgeIndexService.graph()`（`metadataIndex.ts:235-242`，nodes + 去重 edges）。

## 4. Frontmatter 属性管理

- **解析/改写** `src/utils/frontmatter.ts`（yaml 库局部改写，保留注释/键顺序/BOM/EOL/未知字段；`updateFrontmatter` value=null 删除键）。
- **属性卡** `PropertiesView`（阶段 6e 动态化）：读全部 Frontmatter 键（非固定 4 字段），按值类型渲染控件，复用 `commit` 身份三重校验链（`flushPendingEdits` + `isActiveEditorDocument` + 单次 `replaceRange`）。

## 5. Database 基础查询（阶段 6d）

- **查询语言** `src/utils/databaseQuery.ts`（纯函数）：`TABLE`/`LIST`/`TASK` + `FROM`（`#tag`/`"文件夹"`）+ `WHERE`（`=`,!=`,`contains`，AND 连接，引号值）+ `SORT`（ASC/DESC）+ `LIMIT`。
- **白名单字段**：`title`/`status`/`tags`/`due`/`date`/`path` + Frontmatter 属性。
- **执行器** `runDatabaseQuery`（FROM 过滤 → WHERE → SORT → LIMIT；TASK 展开任务行）。
- **结果渲染** `DatabaseQueryResults.tsx`（TABLE 表/LIST 列表/TASK 任务）。
- **范围裁定**：单元格回写（点击单元格写回）延后为后续（避免写盘语义复杂化，只读查询优先）。

## 6. 日历与任务

- **日历** `CalendarView`（月视图按日期分组，`metadataIndex.calendar(month)` 按 due/date）。
- **任务** `TasksView`（done/tag 筛选，`toggleMarkdownTask` 写盘 + 乐观锁 `expectedVersion`）。
- **每日笔记** `createDailyNote`（固定路径 `{root}/daily/YYYY-MM-DD.md`，模板可配延后）。

## 7. 索引与迁移

- `knowledgeIndex.ts`：全量 `scan`（串行逐文件，`MAX_SCAN_FILES=3000` 截断）+ 增量 `upsert`/`remove`/`rename`（`WorkspaceSync` 驱动，保存防抖 600ms）。纯内存无持久化（重启重扫，索引持久化延后）。
- 迁移 `MigrationView`：Obsidian vault 只读分析、Notion HTML→MD 导入、Typora CSS 校验（禁 `@import`/外链/2MiB）。

## 8. 已知缺口

- 索引持久化（重启重扫）延后为后续。
- Database 单元格回写延后为后续。
- 图谱大规模节点（500+）性能基准未测（局部图谱已缓解）。
- 运行时真机冒烟（图谱交互/重命名弹窗/查询条/属性卡编辑）NOT RUN。
- macOS/Linux 未实机验证。