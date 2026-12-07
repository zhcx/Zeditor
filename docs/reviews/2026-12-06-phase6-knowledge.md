# 阶段 6 报告：知识管理闭环（P0 + Database 基础）

> 日期：2026-12-06 ｜ 分支：`fix/code-file-highlighting` ｜ 基线 HEAD：`10a04d9`（v0.7.2）
> 路线图：`docs/implementation/IMPLEMENTATION_ROADMAP.md` 阶段 6（:135-140）
> 前置：阶段 0-5 已完成（见 `docs/reviews/2026-12-06-phase{0..5}-*.md`）

## §0 范围口径

阶段 6 = 知识管理闭环，按 P0 优先 + Database 基础执行，含四个子项：

| 子项 | 内容 | 优先级 |
|---|---|---|
| 6b | WikiLink 重命名/移动引用同步 | P0 |
| 6c | 局部图谱（当前文档为中心 + 缩放/悬停/过滤） | P1 |
| 6d | Database 基础查询（TABLE/LIST/TASK + FROM/WHERE/SORT/LIMIT） | P1 |
| 6e | Frontmatter 属性卡动态化 | P1 |

**范围裁定（用户确认）**：6d 的「单元格回写」（查询结果 → 写回 Frontmatter）延后为后续；本轮查询为只读展示。P2（主题市场/完整 Dataview 兼容/插件生态）未实施。

## §1 完成内容

### 6b — P0 WikiLink 重命名/移动引用同步

**问题（审计确认）**：原 `Sidebar.commitRename` 仅调 `rename_fs_item` 改名，**不改任何 `[[旧名]]` 引用、不刷新知识索引、不同步已打开标签路径**，导致重命名/移动后 WikiLink 与反向链接全部失效。

**Rust 端（`src-tauri/src/commands.rs`）**：
- `rewrite_link_body(body, old_note_name, new_stem, same_dir) -> (String, usize, usize)`：保留 `#锚点`/`|别名`；basename 匹配（去扩展名、忽略大小写，与 `wiki_target_matches` 一致）；同目录改名时路径式链接一并改写（保留目录前缀+扩展名风格），跨目录移动时路径式链接跳过并计数（目录前缀失效，报告待人工复核）。
- `rewrite_wiki_links_in_content(...) -> (String, usize, usize)`：镜像 `markdown_wiki_links` 的可见性状态机——**代码块/行内代码/转义链接内不重写**，保留引用块前缀与行尾换行。
- `update_wiki_references(old_path, new_path, roots, apply) -> WikiReferenceUpdate` 命令：`collect_wiki_files` 扫描 → 逐文件重写 → `apply` 时经 `write_utf8_text_file`（原子 tmp+rename）落盘；`apply=false` 为 dry-run 计数。`WikiReferenceUpdate{updatedFiles, updatedLinks, skippedPathLinks, applied}`。
- 注册于 `src-tauri/src/main.rs`（`find_wiki_backlinks` 后）。
- 8 个单元测试（`wiki_link_tests`）：锚点/别名保留、同目录路径链接、跨目录跳过、代码块/行内代码/转义不重写、引用块前缀+行尾保留。

**前端（`src/components/Sidebar/Sidebar.tsx`）**：`commitRename` 在树更新后，仅对 Markdown 笔记（`isTauriRuntime() && /\.(md|markdown)$/i`）：dry-run 取计数 → `confirmDialog`（应用弹窗体系，非 `window.confirm`）提示「将更新 N 处引用（M 文件），跳过 K 处路径链接」→ 确认后 `apply:true` → 对变更文件 `read_text_document`+`knowledgeIndexService.upsert` 重索引 → `knowledgeIndexService.rename`（未打开文件兜底）→ `useAppStore.setState` 修正已打开标签的 `path`/`title`，激活 `WorkspaceSync` 索引同步。

### 6c — 局部图谱

- **新增 `src/utils/graphLayout.ts`**（纯函数，可 Node 测试）：`buildAdjacency`/`neighborhoodIds`（BFS，N 跳）/`circularLayout`（全局圆环）/`radialLayout`（局部：根中心、环 d=d 跳、奇数环错半步）/`filterGraph`（tag+标题搜索）。
- **新增 `src/components/Knowledge/useGraphViewport.ts`**（hook）：滚轮朝指针缩放（`getScreenCTM().inverse()` 坐标变换，clamp 0.25–4）、指针捕获拖动平移、1:1 重置。
- **重写 `GraphView.tsx`（165 行）**：全局/局部模式切换（局部=以聚焦文档为中心 1–2 跳径向布局）、悬停高亮+邻接淡出、标签过滤+标题搜索、单击选中/双击或 Enter 打开、键盘可达、状态行节点/关系计数。保留守护模式（`<svg`/`<circle`/`<line`/`currentColor`/`onFocus`/`tabIndex={0}`/`openDocument`/`downloadKnowledgeJson`/`KnowledgeEmpty`）。
- **`knowledge.css`** 增图谱交互样式（全 `var()` token，无硬编码色）。
- **新增 `tests/graphLayout.test.ts`**（6 测试）。

### 6d — Database 基础查询

- **新增 `src/utils/databaseQuery.ts`**（纯函数）：`parseDatabaseQuery` + `runDatabaseQuery`。语法 `TABLE/LIST/TASK` + 字段列表（TABLE）+ `FROM #tag|"文件夹"` + `WHERE field (=|!=|contains) value`（AND 连接、引号值）+ `SORT field ASC|DESC` + `LIMIT n`。白名单字段 `title/status/tags/due/date/path` + 任意 Frontmatter 属性；`propertyText/statusOf/dueOf/fieldValue` 镜像 `knowledgeModel`。错误 outcome（缺类型词/字段列表误用/WHERE 无法解析/LIMIT 非正整数）。
- **新增 `DatabaseQueryResults.tsx`**（渲染器）：TASK 只读任务列表（静态复选，非可写，避免写盘语义）/LIST 列表/TABLE 表格，复用 `knowledge.css` token 与 `AppIcon`。
- **重写 `DatabaseView.tsx`（~135 行）**：查询条（输入+清除）+ 查询结果条件渲染；保留既有筛选（status/tag/收藏）、表格/看板、JSON 导出及全部守护模式。
- **`knowledge.css`** 增查询条/列表样式。
- **新增 `tests/databaseQuery.test.ts`**（25 测试：解析/字段解析/执行器过滤·排序·LIMIT·TASK 行·错误）。

### 6e — Frontmatter 属性卡动态化

- **重写 `PropertiesView.tsx`（99 行）**：核心 4 字段（title/status/tags/due）+ **动态枚举 `parsed.data` 全部 Frontmatter 键**（`Object.keys` 过滤核心键）；数组属性（tags 及其他数组）以逗号连接展示、编辑时按 `/[,，\s]+/` 拆分保存；留空保存移除该属性（`updateFrontmatter` null→delete 语义）。保留身份三重校验 / `flushPendingEdits` / `isActiveEditorDocument` / 单次 `replaceRange` / `updateTabContent` / `upsertCurrentContent` 链及全部守护模式。

## §2 文件清单

**新增（阶段 6）**：
- `src/utils/graphLayout.ts`、`src/components/Knowledge/useGraphViewport.ts`（6c）
- `src/utils/databaseQuery.ts`、`src/components/Knowledge/DatabaseQueryResults.tsx`（6d）
- `tests/graphLayout.test.ts`（6）、`tests/databaseQuery.test.ts`（25）

**修改（阶段 6）**：
- `src-tauri/src/commands.rs`（`update_wiki_references` + 重写函数 + 8 测试；累计 +443 含前序阶段）
- `src-tauri/src/main.rs`（命令注册；累计 +88）
- `src/components/Sidebar/Sidebar.tsx`（`commitRename` 引用同步，+32）
- `src/components/Knowledge/GraphView.tsx`（6c 重写，+173/-）
- `src/components/Knowledge/DatabaseView.tsx`（6d 重写，+32/-）
- `src/components/Knowledge/PropertiesView.tsx`（6e 重写，+33/-）
- `src/styles/knowledge.css`（6c 图谱交互 + 6d 查询条/列表，+20/-）

## §3 调用链 / 数据流

- **6b**：`Sidebar.commitRename` →`rename_fs_item`→ `invoke(update_wiki_references, apply:false)` 计数 →`confirmDialog`→ `invoke(apply:true)`；Rust：`collect_wiki_files`→逐文件 `read_to_string`→`rewrite_wiki_links_in_content`（可见性状态机）→`write_utf8_text_file`→`WikiReferenceUpdate`；前端：变更文件 `read_text_document`+`knowledgeIndexService.upsert` 重索引 →`knowledgeIndexService.rename` 兜底→ `useAppStore.setState` 修正标签 path/title →`WorkspaceSync` 订阅同步。
- **6c**：`knowledgeIndexService.graph()`→`filterGraph`(tag/search)→局部?`neighborhoodIds`+`radialLayout`:`circularLayout`→SVG（`useGraphViewport` 缩放/平移）。
- **6d**：`DatabaseView.queryText`→`runDatabaseQuery(queryText, allNotes)`→`parseDatabaseQuery`→FROM/WHERE/SORT/LIMIT→`QueryOutcome{rows/tasks}`→`DatabaseQueryResults` 按类型渲染。
- **6e**：`parseFrontmatter(content)`→`entries`（核心+extra）→`valueFor` 展示→`commit`（身份校验→`updateFrontmatter`→`replaceRange`/`updateTabContent`→`upsertCurrentContent`）。

## §4 测试验收

| 关卡 | 结果 |
|---|---|
| 前端 `npm test` | **1143/1143 通过**（阶段 5 基线 1112 + graphLayout 6 + databaseQuery 25） |
| Rust `cargo test` | **289 passed / 0 failed / 10 ignored**（基线 281 + update_wiki_references 8） |
| `npm run build`（tsc -b + vite） | ✓ 1.96s |
| `npm run lint`（eslint） | exit 0 |
| `cargo fmt --check` | CLEAN |
| `cargo clippy --all-targets -D warnings` | exit 0 |
| 知识 UI 守护 `knowledgePanelWiring` | 10/10（PropertiesView/DatabaseView/GraphView ≤200 行 + 模式断言 + AppIcon/token/仅 knowledge.css） |

## §5 剩余风险 / 已知限制

1. **交互 NOT RUN**：图谱缩放/平移/悬停高亮、重命名确认弹窗、查询条、属性卡编辑均**未在运行应用手工演练**；单元/守护测试仅覆盖逻辑与结构。需真机冒烟。
2. **macOS / Linux NOT RUN**（Windows 开发机）。
3. **6d 范围**：单元格回写（查询结果→属性写回）延后为后续；当前查询只读展示。
4. **WikiLink 引用同步边界**：跨目录移动时路径式链接（`[[folder/Note]]`）跳过并计数（待人工复核），仅重写 basename 链接；目录重命名（非 `.md`）不触发引用同步（wiki 链接按 basename 解析，不受目录名影响）——设计如此。
5. **知识索引纯内存**（重启重扫，`MAX_SCAN_FILES=3000` 截断）——既有限制，阶段 6 未处理。
6. **属性卡类型**：布尔/数字未强制转换（标量按字符串保存，数组按拆分保存）——较旧版（所有非 tags 值类型丢失）为改善；完整类型感知编辑（日期选择器等）未做。
7. **LF/CRLF**：新/改文件以 LF 写入，Windows 下 git 提示将转 CRLF（无害）。

## §6 Git 状态

分支 `fix/code-file-highlighting`，HEAD `10a04d9`（v0.7.2）。**阶段 0-6 改动全部未提交**：25 个已跟踪文件变更（累计 +1356/-106，含前序阶段）；未跟踪新增含 `docs/`、`scripts/`、`themes/`、新组件与测试。阶段 6 净增 6 文件 + 修改 7 文件。

## §7 停止门禁

1. **阶段 6 目标是否达成？** 是——6b/6c/6d/6e 全部完成，全质量门绿（前端 1143/0、Rust 289/0、build/lint/fmt/clippy/守护 全过）。
2. **有无未解决风险？** 有——交互真机冒烟 NOT RUN（需运行应用手工验证）；macOS/Linux NOT RUN；单元格回写延后为后续。
3. **是否进入阶段 7（图片资源管理）？** 待用户确认。
