# Zeditor × Morz 对标升级审计报告

- **审计对象**：`D:\Projects\Zeditor` @ `10a04d9`（v0.7.2，main = origin/main，工作树干净，仅 `docs/reviews/2026-12-04-rust-architecture-audit.md` 未跟踪）
- **审计日期**：2026-12-06
- **参考项目**：Morz（`cumany/Morz` @ `2397e50`）。Morz 应用本体非开源（README 明示，MIT 仅覆盖 docs/registry/示例插件），本审计只借鉴其设计、交互、主题机制与知识管理思路，不复制其未开源代码。
- **审计方式**：全仓库只读审计，五条专项线并行（主题-UI / 编辑器-Markdown / 知识管理 / 内容与导出工具 / 平台-工程），全部结论附 `file:line` 证据。未修改任何文件、未执行构建/测试、无 git 写操作。
- **分级口径**：A=完整实现无需重复开发 / B=已有需优化 / C=部分实现需补全 / D=缺失需新增 / E=架构问题需重新设计。

---

## 一、当前架构分析

### 1.1 规模基线【已确认】

| 层 | 规模 | 说明 |
|---|---|---|
| 前端 | 260 个 ts/tsx，约 50k 行 | components 25,201/102 文件、utils 14,191/116、stores 4,803/11、services 1,440/17、i18n 1,211/2、themes 975/4、hooks 126/2、types 304/3 |
| Rust | 51 文件，约 29,000 行 | commands.rs 4,223（50 命令、main.rs 注册 109 handler）、agent/ 5,071、ai/ 3,616、webdav/ 7,199、converter.rs 1,153、recycle.rs 1,006、recovery.rs 615、local_history.rs 410、mcp/ 1,311、pdf/ 640 |
| 测试 | 前端 167 个 node:test 文件；Rust 221 个 #[test]/31 文件 | 无 jsdom/happy-dom/@testing-library（grep 零命中）：无 DOM 级、无 IPC 级覆盖 |
| 样式 | 18 个 CSS 共 18,004 行，去重 213 个自定义属性 | main.css 11,531 行/268 属性；workbench.css 2,870 行/81 个 `--ui-*` |
| 最大文件 | SettingsPanel.tsx 2,086、Editor.tsx 1,833、wysiwygSession.ts 1,772、aiStore.ts 1,770、App.tsx 1,692、appStore.ts 1,621、commands.rs 4,223 | 巨型文件是主要可维护性债 |

### 1.2 模块依赖图（文字版）

```
App.tsx ─┬─ stores/{appStore,editorStore,aiStore,pluginStore,knowledgeStore,...}（Zustand+localStorage）
         ├─ Sidebar ── workspaceTree.ts（懒加载/合并语义）── IPC read_folder/create_*/delete/rename/copy
         │            └─ DocumentSwitcher ── IPC workspace_search（代际取消+10s缓存+2s预算）
         ├─ TabsBar/Editor ── Monaco ⇄ Wysiwyg（editorViewMemory 桥接）── documentFormats.ts
         │            └─ save_file_content_checked ── CAS(file_version) ── FileConflict 组件
         ├─ Knowledge/* ── knowledgeStore ── knowledgeIndex.ts（内存索引）── metadataIndex.ts
         ├─ Recovery/Recycle ── IPC recovery_snapshot*/recycle_*
         ├─ AI/Chatbot/AIPalette ── IPC ai_* ── ai/client.rs（SSE）── MCP/Agent
         ├─ SafePluginsPanel ── pluginStore ── pluginManifest（纯 JSON 校验）── pluginActions
         └─ 浏览器模式：FileSystemDirectoryHandle + vite dev /api/* 中间件（双运行时）
Rust: main.rs ─┬─ AgentSupervisor(agent-runtime/)  ├─ ConverterManager（ed25519 验签）
               ├─ WebDavSyncManager(webdav-pending.json)+S3SyncManager(s3-pending.json)
               ├─ McpBridge(127.0.0.1+mcp_bridge.json token) ⇄ bin/mcp_server.rs（WS sidecar）
               └─ commands.rs（50 命令）→ recycle/recovery/local_history/file_version/text_encoding/imaging/export_image/pdf
双副本常量：main.rs:71-100 OPENABLE_TEXT_EXTENSIONS ⇄ src/utils/documentFormats.ts（注释互指"请同步"）
```

### 1.3 架构资产（成熟度高，必须保持，不得破坏）【已确认】

1. **单一 MarkdownIt 实例**（`src/utils/markdownPipeline.ts:28-31`）：预览与 WYSIWYG 共用，排版一致；DOMPurify 安全收口完整（`safeHtml.ts:3-7,23-54`）。
2. **EditorController 双表面适配**（`WysiwygController.ts:1-10`、`Editor.tsx:240-406`）：工具栏/AI/状态栏/大纲在两个编辑面零改动复用——本项目最重要的架构资产。
3. **跨表面共享撤销**（`documentHistory.ts:3-4`）：每 tab 一个 UndoStack，Monaco 与 WYSIWYG 共用，切换表面不丢 undo。
4. **块级逐字写回**（`utils/wysiwyg/blocks.ts:1-8`）：源码是唯一真相，写回只替换块区间。
5. **CAS 版本保护**（`save_file_content_checked`，commands.rs:1106-1155）：冲突回传 status+当前内容，FileConflict 组件消费。
6. **回收站先记账后删除**（`recycle.rs:1-2` 注释自证）：绝不静默永久删除；Windows 走 Win32 IFileOperation。
7. **搜索代际取消**（`WORKSPACE_SEARCH_GENERATION`，commands.rs:2227/2506/2557）+ 文件清单缓存 + 双预算（1500 文件/2s）。
8. **声明式插件白名单**（`pluginManifest.ts`）：零代码执行面，加载时重跑 manifest 校验防存储篡改（`pluginStore.ts:20-25`）。
9. **主题对比度自动派生**（`colorTokens.ts:55-83`）：accessibleSolidColor/accessibleTextColor 保证 AA 4.5:1——超过 Morz 的人工验收模式。
10. **验证脚本文化**：scripts/ 34 个（7 benchmark + 24 verify-*）；发布门禁强制 `docs/releases/<tag>.md` 存在（build.yml:116-117）。

### 1.4 双运行时【已确认】

存在非 Tauri 浏览器模式（`Sidebar.tsx:237` FileSystemDirectoryHandle、`vite.config.ts:68-94` dev 中间件），`platformShortcuts.ts`/`documentFormats.ts` 按环境分支。任何新功能设计必须考虑双运行时降级路径。

---

## 二、逐模块审计（20 模块）

### 2.1 目录与模块依赖 — B

- 现状：结构清晰（components 33 目录、utils ~100 文件、stores 11 个），但 `commands.rs` 4,223 行 50 命令单文件是最大可维护性债；`App.tsx` 1,692 行、`SettingsPanel.tsx` 2,086 行同类问题。
- 债务：工作区状态职责错位——`Sidebar.tsx:194` 组件本地 state + localStorage `zeditor.workspace-roots:70`，`appStore.ts:1590` 占位注释自证状态不在 Zustand，跨组件共享需走 props/事件。
- 重构价值：commands.rs 按域拆分（文件/媒体/工作区/更新/历史）值得做；组件巨型文件随功能迭代渐进拆分。
- 新需求：无（结构本身不需新增）。

### 2.2 React 组件体系 — B

- 现状：`App.tsx:1316-1692` 骨架（TitleBar→ActivityBar→Sidebar+workspace-shell→模式机 split/source/wysiwyg/immersive/zen）；`workspaceLayoutStore.ts`（50 行）分屏布局持久化；图标单一体系 AppIcon+127 个 24×24 几何图标（`iconGeometry.ts`）；i18n 5 语言（键为中文原文的条目式翻译表）。
- 缺口：无统一命令面板注册中心（命令走 MenuBar 事件派发，grep `commandRegistry` 不存在）；无组件级测试。
- 债务：`public/icons.svg` 遗留 6 symbol；OutlinePanel 与 ImmersiveOutline 重复度约 60% 未抽共享组件。
- 评级依据：体系完整（A-），缺命令面板抽象与组件测试（B+）。

### 2.3 Monaco 编辑器 — B

- 现状【已确认】：`Editor.tsx` 实现 EditorController（surface:'source'）；自研 documentHistory 全文快照栈（不用 Monaco 内建 undo，`Editor.tsx:377-389`）；36 语言注册（`monacoLanguages.ts:113`）+38 语言 ID 映射（`codeLanguages.ts`）；折叠 provider、脚注 hover、智能配对（`smartPairs.ts`）、表格内 Tab/Enter/方向键导航（:1287-1315）、粘贴图片/富文本链（:1407-1485）、右键菜单 531 行。
- 缺口：表格仅结构编辑（公式/排序/拖动/填充柄全缺，见 2.15 关联）；无项目级多光标增强命令。
- 债务【E 级架构不一致】：`monacoLoader.ts` 注释声称 Monaco 唯一懒加载边界，但 `Editor.tsx:5-7` 静态 import monaco-editor 绕过边界；只有 `SecondaryEditor.tsx` 走 loader。应统一或修正边界划分。
- 分屏：`SplitEditorWorkspace.tsx`（78 行）+`SecondaryEditor.tsx`（150 行）独立 model，A 级。

### 2.4 WYSIWYG — B

- 现状【已确认】：`wysiwygSession.ts`（1,772 行）源码唯一真相；IME 期间暂停写回（:397-403）；250ms 防抖写回；光标双向映射（`offsetMap.ts:112`）；共享 UndoStack + `canApplyHistory` 过期守卫（`WysiwygEditor.tsx:488-491`）；渐进渲染预算（`renderBudget.ts`）；19 个 wysiwyg* 测试覆盖纯逻辑层。
- 缺口【D】：无查找/替换（`zeditor-editor-find` 只接 Monaco）；无拖拽（文件拖入、块拖拽排序均无，全目录 grep drop/dragstart 零命中）；`WysiwygEditor.tsx:531` 用 `window.alert` 阻塞弹窗（体验债，违反应用弹窗体系）。
- 风险【已确认代码】：`blockSerialize.ts:237-241` writeTable 从 DOM 重建表格，总是补首尾管道+重排分隔行——编辑任一单元格可能整表重排源码，与"逐字保留"总原则存在局部例外（有 sourcePreservation.test.ts 兜底）。
- 能力不对称：从 Monaco 切 WYSIWYG 会失去查找替换与拖拽。

### 2.5 Markdown 解析渲染管线 — A

- 现状：单实例 + 自定义规则（脚注/source_line_anchors/image_size_attributes/preview_source_lines/taskLists/wikiLinks/媒体占位/KaTeX 带 data-tex 回写还原）；`renderMarkdownToHtml` 过 DOMPurify（html+svg+mathMl profiles、FORBID_TAGS、iframe 三主机白名单）；配套 markdownLint（520 行 10 规则）、chineseTypography（259 行）、htmlToMarkdown（356 行）。
- 测试：markdownPipeline.test.ts/sourcePreservation.test.ts 存在，纯函数可直接断言。
- 风险【推断】：`html:true` 依赖消毒层，任何绕过 `renderMarkdownToHtml` 直接插 DOM 的新代码都是 XSS 面——建议加测试锁住"预览/WYSIWYG 只走消毒入口"。
- lint 规则编号缺口：E01-E07/W01/W03/W04（W02 未出现），应注明是否有意。

### 2.6 主题系统与 CSS Token — B（引擎底座 A，外围 D）

- 现状【已确认，第一手核查】：12 套硬编码主题（`themes/index.ts:551`，命名参考 ColaMD）：浅色 6（vscode-light/elegant-light/notion-light/writer-light/bear-light/sepia-light）+深色 6（vscode-dark/gruvbox-dark/midnight-dark/solarized-dark/nord-dark/dracula-dark）。lightBase(:71-108)/darkBase(:110-147) 各约 38 token；★lightBase 色值与任务书 Ocean Blue 完全一致、darkBase 与 Midnight 完全一致（旗舰对即两套主题雏形）。
- 注入管道：`apply.ts:47-54` 行内注入 `<html>`（优先级高于样式表），广播 `zeditor-theme-change` 事件；监听者 Editor.tsx:1390/Preview.tsx:87/MarkmapViewer.tsx:102/WorkflowCanvas.tsx:85/App.tsx:719；`theme-boot.js` 首帧防闪（CSP 禁 inline）。
- 派生管道：`monaco.ts:89-236` 约 70 个 Monaco 颜色键+33 条 token rules；★toMonacoColor(:75-80) 归一化防御（Monaco 只认 #hex，rgba 回退纯红）必须保留。
- 三层 Token 契约：主题语义层（~38 base+派生）→ 别名层（main.css:8）→ `--ui-*` 工作台契约层（workbench.css 81 个，2026-11-28 建立）。
- ★结构性问题【已确认】：明暗双轨并存——main.css:128 `[data-theme$="-dark"]` 深色覆盖块+组件级补丁，但 JS 行内注入优先级最高→CSS 深色块对 12 套主题基本死代码，只对首帧和回退有效。
- 硬编码重灾区：presentation.css 26 处（最严重）、main.css 变量定义外 156 处、WorkflowCanvas.tsx 26 处 hex、WeChatExportDialog.tsx 30 处、exportTemplates.ts:52 全套硬编码。
- 缺口【D】：无主题文件格式/加载器/manifest；无 per-theme 设置（Style Settings 等价物）；导出与主题零联动；无主题预览卡（SettingsSelect 纯文字）；theme-boot.js:9 validThemes 白名单仅 2 套旗舰。
- Markdown 渲染样式已全面 token 化（main.css:4574-4716 .preview-document 全套）——做 Markdown 主题层最干净的存量。
- 重构价值：E→B 的关键是建立"主题作为用户资产"外围（格式/加载/设置/导出联动/校验），底座不动。

### 2.7 文件管理与工作区 — B+

- 现状【已确认】：多工作区（Sidebar 本地 state+localStorage 持久化）；懒加载树（`workspaceTree.ts` 合并语义防刷新丢展开层）；文件操作全链核对（create/delete→回收站/rename/copy/restore）；搜索双轨（当前文档内存搜索 + workspace_search 代际取消/缓存/预算/替换不可截断）；recovery 快照机制（App.tsx:563-588 串行队列）；single-instance open-files。
- 缺口【已确认】：①文件树无虚拟化（`Sidebar.tsx:832` renderNodes 递归渲染全部节点，1000+ 文件目录=1000+ DOM 节点，当前最明显性能悬崖）；②无拖拽移动文件；③无标签页会话恢复（重启后已保存文件的标签布局/顺序不恢复）。
- 新安全发现 N1【已确认】：`save_file_bytes:1046`/`save_file_content:1080`/`save_file_content_checked:1106` 三个覆盖写命令均无 `ensure_fs_authorized` 校验（create/delete/rename/copy 均有）——任意已授权 UI 路径可覆写工作区外任意可写文件。建议并入 P0。

### 2.8 WikiLink / 反向链接 — C+

- 现状：解析（`wikiLinks.ts:26-49` 支持 [[笔记]]/|别名/#标题/^块id）；补全（wikiCompletionProvider 触发字符 [，取前 30，模糊打分）；打开（resolve_wiki_link，commands.rs:3120，预算+30s TTL 缓存）；反链（BacklinksSection 内存索引优先+Rust fallback，>2MB 跳过）。
- 缺口：未解析链接仅视觉标记，点击不创建（三个入口均报错）；unlinkedMentions（metadataIndex.ts:200-206）无 UI 消费方；wiki 链接是 `<span class="wiki-link">` 无 hover 预览（linkPreview 只挂 `<a>`）。
- ★最严重缺陷【已确认】：重命名/移动不更新引用——`Sidebar.tsx:501-533` rename_fs_item（commands.rs:1620）只改文件系统，不改任何 [[旧名]] 引用、不刷新索引、不同步已开标签路径；Rust 侧无批量更新引用命令。知识库规模化的阻断点，P0。

### 2.9 知识图谱 — D

- 现状：`GraphView.tsx`（71 行）纯 SVG 固定 360×280 viewBox 节点均匀圆环(:20-24)，无力导向；数据源 knowledgeIndexService.graph()（全量节点+去重边）；仅 JSON 导出。
- 缺口：缩放/拖拽/悬停高亮/局部图谱/过滤/搜索/孤立节点/二级展开全缺；500+ 节点重叠不可读，无性能设计。
- 改造路径：先做局部图谱（当前文档 1 跳子图，复用索引 backlinks/links）+悬停高亮+缩放；力导向可评估 d3-force/sigma.js（注意 bundle 体积），节点多时视口裁剪。

### 2.10 Frontmatter / 属性管理 — C-

- 现状：`frontmatter.ts:59-90` yaml 库局部改写（保留注释/键顺序/BOM/EOL，无 fm 自动新建）质量较好；PropertiesView 仅当前文档 4 固定字段（title/status/tags/due），三重竞态防护，经编辑器内存写入不直接写盘。
- 缺口：无编辑器内 frontmatter 专属 UI、无属性类型识别/日期控件/自动补全、无按任意属性筛选；属性卡固定 4 字段。
- 改造路径：属性卡动态化（读全部键按值类型渲染控件，复用 updateFrontmatter）成本低收益高。

### 2.11 Database 查询 — D

- 现状：`DatabaseView.tsx`（109 行）纯 UI 表格/看板，无查询语言（全仓无 TABLE/FROM/WHERE/SORT/LIMIT 语法代码【已确认】）；筛选仅 status/tag 下拉+收藏；列固定；数据源 knowledgeIndexService.all()；MetadataIndex.query（metadataIndex.ts:208-215）支持单条件但 UI 未用。
- 改造路径（P1，任务书口径仅基础查询）：TABLE/LIST/TASK/FROM/WHERE/SORT/LIMIT 白名单字段查询，复用 MetadataIndex.query 扩展 property 条件+表格列配置+点单元格写回复用 updateFrontmatter+expectedVersion 链路（参照 knowledgeActions.ts:8-25）。不要求完整 Dataview 兼容（P2 暂缓项）。

### 2.12 日历与任务 — C-

- 现状：CalendarView 月视图按日期分组列表（非网格）；createDailyNote 固定路径 {root}/daily/YYYY-MM-DD.md+固定模板+create_file_exclusive 防覆盖；TasksView 任务列表（done/tag 筛选），勾选回写走乐观锁链路。
- 缺口：无模板/文件名/周起始配置；模板不写 date frontmatter；无任务新建/编辑/删除/due 排序/多状态。

### 2.13 图片管理 — B（导入链）/ D（资源管理）

- 现状【已确认】：导入链路扎实——`imageAssets.ts` 要求已保存文档+.assets 同级目录；Rust 侧 assets_target_dir(:1709-1727) 路径安全、reserve_asset_name 冲突后缀、64MB 上限、base64 直写命名"粘贴图片-时间戳"；剪贴板粘贴链完整（Editor.tsx:1407-1485，防串文档）；图床四服务（local/cloudinary/picgo/s3）+50MB 上限；导出内嵌 imaging.rs embed_images（HTML/PDF/Word 共用）+export_image.rs 路径约束完整。
- 缺口【D×3 已确认】：①无拖拽导入（全仓 grep onDrop/dataTransfer 零命中；media.ts:41 注释声称拖放识别是空头支票）；②无灯箱预览；③资源管理空白——linkCheck 四态检测存在但消费方仅 aiStore 诊断流，无缺失图片清单 UI、无"文件已移动→批量改路径"修复工具、无资源面板。
- 图片语法【C】：支持 {width= height=} 像素属性，但无对齐/图注/画廊语法（对照 Morz）。
- 死代码【已确认】：`src-tauri/src/image/custom.rs`（90 行）未被 mod.rs 声明、全仓零引用——编译不进，应接入或删除。
- WebP/压缩：不存在（sharp 仅 devDep 用于图标生成）。
- 架构债：图片管线无统一抽象——本地导入/媒体/图床/导出内嵌四套各自为政，缓存失效各自实现；资源面板落地前建议先收敛 ImageSource 接口层。

### 2.14 专注模式 / 打字机 / 大纲 — B（沉浸 A-）

- 现状：五模式机（split/source/wysiwyg/immersive/zen）；沉浸策略单一来源（`immersiveWorkspace.ts:17-29`）；Esc 退出健壮（对话框/输入法守卫）；行宽控制（reading-view.css `--content-width` 可拖动）；大纲解析器（markdownOutline.ts ATX+Setext+围栏跳过，有测试）；滚动同步锚点体系（`[data-source-line]`，App.tsx:1121）。
- 缺口【D×3 已确认】：①打字机模式零实现（grep typewriter/centerLine 零命中）；②阅读进度零实现；③大纲无 scrollspy——is-active 只标记最近点击项（ImmersiveOutline.tsx:24），滚动时当前章节不高亮；无大纲搜索/层级折叠/拖拽。
- 改造成本低：scrollspy 可直接复用 `[data-source-line]` 锚点+IntersectionObserver；打字机可参照 ImmersiveOutline.tsx:28-36 的 revealOffset 调用。

### 2.15 PDF / DOCX / HTML 导出 — C（PDF）/ B+（DOCX）/ B（HTML）

- **PDF【C】**：管线工程质量好（浏览器池 Mutex 串行+崩溃重建+TabGuard RAII+uuid 临时文件+字体探测+五阶段进度），但输出能力面窄【已确认】：❌无书签（Chrome print-to-pdf 不产 outline）；❌TOC 仅标题列表无页码（exportTemplates.ts:45 正则提取 `<ol>`）；❌页码默认关闭且开启后是 Chrome 默认页眉页脚（含 file:// 临时路径泄露）；★exportTemplates.ts:52 `.page-number:after{content:counter(page)}` 失效【推断高置信 Bug】——counter(page) 只在 @page margin box 有效，Chrome 不支持 body 内容使用，footer 渲染成"第 页"；❌无 A5；❌无打印预览；❌固定浅色不跟随主题。两条 PDF 路径并存（MenuBar 直导 options:null vs PdfExportDialog 完整选项）功能重叠维护分叉。
- **DOCX【B+，四种导出里最完整】**：原生 HeadingLevel 1-6（导航窗格可见）+TableOfContents 字段（hyperlink+updateFields）+页脚"第 X 页/共 Y 页"+原生脚注+图片缩放+图表 PNG+任务列表检测+代码块 shading+表格样式+9 级列表；缺口：无图片对齐/图注/画廊、块级公式仅 TeX 原文+warning（无 OMML/转图）、无 Callout 样式。不建议换库（Pandoc 引入外部二进制依赖违背本地优先）。
- **HTML【B】**：embed_images+wrap_html_page 可用；债务：双重样式源（wrapper `<style>` 在 head+模板片段在 body，两处 @page margin 一个来自 settings.pdf_margin 一个来自 template.margin，级联后者胜——语义混乱【推断需实测】）；缺"无样式 HTML"变体与"复制为 HTML 代码"。
- **长图【C，P0 缺陷】**：`ImageExportDialog.tsx:77-87` 宽度固定 1200/高度=宽/比例固定+容器 overflow:hidden——【已确认】长文档超出固定高度即被裁切，无自动高度长图、无分页、无 zip（对照 Morz >6000px 自动分页）。
- **公众号【B】**：6 主题内联样式+富文本复制+封面，够用。
- Markdown 导出/工作区备份/静态站：无（超本轮核心范围，仅记录）。

### 2.16 AI / Agent / MCP — B

- 现状：ai/client.rs 2,255 行（SSE 流式+假流式旧路径 client.rs:1865-1933 收完再 emit）；4 个本地 Agent 适配器（Claude Code/Codex/OpenCode/Pi，agent/adapters.rs 1,240 行）；MCP 桥（127.0.0.1+UUID token+Hello 握手，mcp/mod.rs:83/177/251）+sidecar；Agent worktree 隔离（agent/mod.rs:258/145）；--agent-permission-hook 子进程模式（main.rs:160-173）。
- 性能【已确认】：SSE O(n²)（client.rs:1696-1698 每收一帧 `buffer[pos+2..].to_string()` 复制整个剩余缓冲）——P1 修复（VecDeque/增量消费）。
- 债务：is_transient_ai_error 中文关键词匹配（client.rs:841）；call_api_with_messages(:400)/call_chat_api(:501) 重复约 100 行；无 usage 统计；S5 AI key 每次请求回传前端（aiStore.ts:1531）。
- 安全：S6 is_hard_denied 关键词黑名单可绕过（agent/mod.rs:1382-1446）；watch_permission_bridge async 循环内同步 fs（:1458-1468）；spawn_opencode_turn async 内 TcpListener::bind（:973）。

### 2.17 插件系统与安全 — A-（安全）/ D（生态）

- 现状【已确认】：当前"插件"=纯声明式 JSON，零代码执行面。pluginManifest.ts（107 行）：权限仅 commands/slash/panel 三种；动作仅 insert-text（≤20,000 字符）或 dispatch（白名单 3 事件）；面板仅 {title, markdown ≤50,000}；显式拒绝 code/script/entrypoint/module/url 键。pluginStore 加载时重跑校验防篡改。
- 评级：安全边界 A（无 JS 执行面→无沙箱需求）；生态能力 D（无 UI 扩展/生命周期钩子/存储 API/依赖解析——高级插件生态的基础不存在）。
- 决策建议：维持"数据插件+MCP 扩展"双轨，不引入 JS 执行面；若未来升级真代码插件，需全新架构决策（沙箱/权限模型/签名分发），ed25519-dalek 基建可复用（当前用于转换器 manifest 签名）。
- 平台安全缺口：`shell:allow-open` 正则允许 `file:///`（可被诱导打开本地文件，建议收紧为 https?/mailto/tel）；capabilities/default.json 重复权限条目（无害应清理）；fs 插件权限宽（S7：read/write/copy/mkdir/remove/rename/exists 全开无 scope——虽然应用文件 IO 实际走自研命令，插件面仍暴露 Tauri fs API）。

### 2.18 Rust 后端命令 / 存储 / 事件通信 — A-（核心模块）/ B（工程债）

- 核心模块【已确认设计严谨】：local_history.rs（原子写 tmp+rename、90 天/100 版/单版 5MB、sha256 指纹、字符集校验防路径穿越、三套版本体系职责分离）；recovery.rs（拒绝过期写入+丢弃迟到旧写，竞态正确；轻微债：单 JSON 全量重写最坏 32MB 同步写）；recycle.rs（先记账后删除、payload 位置 UUID 派生拒绝 webview 传入防伪造）；file_version.rs（流式哈希避免大文件入内存）。
- 工程债【已确认】：①webdav 31 处 std::fs/0 处 tokio::fs（在 spawn_blocking 内尚可，但与 tokio full 依赖不匹配）；②commands.rs 75 处 std::fs 在 pub async fn；③Result<_,String> 403 行无结构化错误；④SSE O(n²)；⑤双副本常量（main.rs:71-100 ⇄ documentFormats.ts 注释互指需人工同步）。
- 存储路径全图：app_config_dir（settings.json/mcp_bridge.json/agent bridge）+app_data_dir（agent-runtime/webdav-pending/s3-pending/recycle/local-history/recovery-snapshots）+崩溃日志 %TEMP%/zeditor_crash.log（>1MiB 轮转）。
- 事件通信：Tauri event 体系（zeditor-* CustomEvent 前端+emit 后端），主题切换/知识更新/导出进度等均有事件广播——新组件应继续走事件而非 props 穿透。

### 2.19 Win / macOS / Linux 平台适配 — A-

- 矩阵【已确认】：窗口（Win 自绘标题栏 decorations=false/macOS Overlay 红绿灯+启动闪屏 visible=false/Linux 用主 conf）；文件关联（Win NSIS installerHooks+WiX/80 扩展名/macOS icns fileAssociations/Linux 无专属）；回收站（Win 原生 IFileOperation/trash crate；★macOS list/restore 降级"请使用系统废纸篓"——平台功能不一致点）；签名（Win CI 签名+验证脚本/macOS 可选/Linux 无）；sidecar（Win conf externalBin:[] MSI ICE30 修复/Linux 防重复）。
- 前端平台层：platform.ts 三重探测+metaKey/ctrlKey 分支+9 个平台测试。
- CSP：精细配置（connect-src dev ws、frame-src 三视频白名单、object-src 'none'、form-action 'none'）。
- 缺口：macOS 回收站功能不一致；shell:allow-open file:///（见 2.17）；三平台实机验证不足（DESIGN.md Known Gaps 自证）。

### 2.20 自动化测试 / 构建 / 发布 — B+

- 测试：node --test 原生 runner（Node ≥22.12 type-stripping 直跑 .ts，选型激进但自洽）；166 文件主题分布清晰（wysiwyg 19/editor 11/platform 9/knowledge 8/导出 7/security 4 等）；Rust 221 测试 CI 强制。缺口：无 DOM 级/IPC 级测试基础设施。
- 构建：tsc -b && vite build；release profile 体积优先画像（panic=abort+lto+opt-level="s"+strip+codegen-units=1）。
- 发布流水线：quality-checks→prepare-release（强制 release notes）→macOS 双 target→Linux→Windows；converter.yml 独立发布签名 manifest；deploy-docs.yml。
- 缺口【已确认】：①无 PR 门禁（S8，contributor 改动直接进 main）；②npm audit 网络故障静默放行（build.yml:89-95）；③verify-*/benchmark 34 脚本无 CI 集成（人工执行）；④前端无组件级测试。

---

## 三、Zeditor × Morz 功能对照表

| 能力域 | Morz | Zeditor 现状 | 差距判定 |
|---|---|---|---|
| 编辑内核 | Typora 式 WYSIWYG+源码+阅读三视图 | 五模式机（split/source/wysiwyg/immersive/zen）+双表面 EditorController | **Zeditor 更强（A）** |
| 表格 | 就地编辑/=SUM 公式/排序/填充柄/整格撤销 | 结构编辑 A；公式/排序/填充柄/TSV 粘贴/宽表预览 D | **大缺口（P0）** |
| 代码块 | 100+ 语言 | Monaco 36 语言注册+highlight.js 子集 | 基本对等（A-） |
| 数学公式 | MathJax 4 离线 | KaTeX（带 data-tex 回写还原） | 对等（A） |
| 图形 | Mermaid | Mermaid+Markmap+workflow+reveal.js | **Zeditor 更强（A）** |
| 脚注/提示块 | 脚注+GitHub alerts+卡片列 | 脚注有；alerts/卡片列无 | 中缺口 |
| WikiLink/块引用 | [[页面#^块id]]/![[嵌入]] 原生 | 解析/补全/反链有；点击创建/hover 预览/重命名同步无 | **C+（重命名同步 P0）** |
| 反链 | 有 | 内存索引+Rust fallback | B+ |
| 标签/属性 | 属性卡 | Frontmatter 局部改写+固定 4 字段属性卡 | C- |
| 大纲 | 每日笔记导向 | 全文档大纲（ATX+Setext）无 scrollspy | B- |
| 图谱 | 局部+全局 | 全局静态圆环 SVG | **D（P1 局部图谱先行）** |
| 数据查询 | Dataview 子集（TABLE/LIST/TASK/FROM/WHERE/SORT/GROUP BY/LIMIT+dataviewjs） | 无查询语言（纯 UI 筛选） | **D（P1 基础查询）** |
| 每日笔记/模板 | 有（模板可配置） | 固定模板+固定路径 | C- |
| 日历/收藏 | 有 | 月视图分组列表+localStorage 收藏 | C-/B |
| 命令面板 | 有（拼音搜索） | 无统一注册中心（MenuBar 事件派发） | C |
| 图片上传 | 图床 | 本地 assets+Cloudinary/PicGo/S3 | A- |
| 图片对齐/图注/画廊 | 有（|nocap/画廊表格） | 仅 {width= height=} | C |
| 图片拖拽/灯箱/资源修复 | —（手册未载拖拽） | 全缺 | **D×3（P1）** |
| PDF | 页码/TOC 页码/书签（Win 强） | 管线好但页码默认关+counter(page) 失效+无书签+TOC 无页码 | **C（P0 修页码，P1 评估书签）** |
| Word | 大纲/画廊/脚注 | 原生标题/TOC 字段/页码/脚注（最完整导出） | B+（补图注/对齐/公式图可到 A-） |
| HTML | 完整网页+无样式变体 | 可用（双重样式源债务） | B |
| 长图 | 宽度预设/DPR/>6000px 分页 zip | 固定 1200+overflow:hidden **裁切缺陷** | **C（P0 缺陷）** |
| 公众号导出 | —（复制能力） | 6 主题+富文本复制+封面 | Zeditor 特有（B） |
| DOCX 导入 | 有（实验性往返） | 无 | 中缺口（超本轮范围） |
| 插件 | SDK+注册表市场 | 声明式 JSON 安全插件（零代码面） | 安全 A-/生态 D（维持双轨决策） |
| 主题 | 8 内置+市场+Style Settings 8 类型+导出跟随 | 12 套硬编码+注入管道强+无市场+无 per-theme 设置+导出零联动 | **引擎底座 A/外围 D（P0 核心）** |
| 主题对比度保障 | 人工验收清单 | colorTokens.ts 自动 AA 4.5:1 | **Zeditor 更强** |
| 云同步 | 无（明确） | WebDAV+S3 备份 | Zeditor 更强 |
| 文件历史 | 50 条/7 天 | 90 天/100 版/5MB/原子写 | Zeditor 更强 |
| 回收站 | 有 | 先记账后删除（Win 原生/trash；macOS 降级） | A- |
| 应用锁/隐私 | PIN/生物识别+本地诊断 | 无应用锁；崩溃日志本地 | 中缺口（超本轮范围） |
| i18n | —（未载） | 5 语言 | Zeditor 更强 |
| 平台 | Win/mac/Linux/Android/PWA | Win/mac/Linux | 中缺口（Android/PWA 超范围） |
| 更新机制 | minisign 签名+国内镜像 | CI 签名+自动更新（audit 静默放行债务） | 基本对等 |
| MCP/AI 客户端 | MCP 外部访问开关（默认关） | MCP 桥+sidecar+4 Agent 适配器+审批 Hook | Zeditor 更强 |

---

## 四、已有功能与实际完成度（重点纠偏：不重复开发）

以下能力**已完整实现**，本轮禁止重复建设：

1. 五模式编辑机+双表面适配+跨表面撤销（A）
2. Markdown 渲染管线+消毒收口+lint（A）
3. 主题注入管道+Monaco 主题派生+对比度派生+首帧防闪（A 底座）
4. 文件树懒加载+工作区搜索（代际取消）+回收站+本地历史+recovery（A-/B+）
5. WikiLink 解析/补全/反链（B+ 部分）
6. 图片导入链（本地+图床四服务）+导出内嵌（A-）
7. DOCX 导出（原生标题/TOC/页码/脚注）（B+）
8. 声明式安全插件（A 安全边界）
9. MCP 桥+4 Agent 适配（B）
10. 五语言 i18n+平台探测层+精细 CSP（A-）

以下能力**部分实现需补全**（C 级，本轮重点）：表格计算层、知识管理（重命名同步/图谱/Database/属性卡）、图片资源管理、专注/打字机/大纲、PDF 输出能力、Frontmatter。

以下能力**完全缺失需新增**（D 级，本轮按 P0/P1 落地）：表格公式/排序/填充柄/TSV 粘贴、主题文件引擎外围、打字机模式、图片拖拽/灯箱/资源修复、查询语言。

---

## 四·五、最值得改造的十项功能（按价值/成本排序）

| # | 功能 | 现状→目标 | 价值 | 成本 | 优先级 |
|---|---|---|---|---|---|
| 1 | **主题引擎用户资产化** | 12 套硬编码 TS 主题 → 文件化 manifest+CSS 主题、4 套旗舰（Ocean Blue/Midnight/Paper/Blue Topaz）各明暗+export、主题设置面板、导入导出+SHA-256、导出跟随主题 | 任务书核心；主题成为可分发资产；Zeditor 注入管道底座已强，外围全缺 | 中-高 | P0 |
| 2 | **表格公式引擎** | 表格仅结构编辑 → 独立纯函数公式解析器（禁 eval）、SUM/AVERAGE/MIN/MAX/COUNT+四则、依赖计算/循环引用检测/增量重算、结果不破坏原始 Markdown | 任务书核心；Morz 已验证 =SUM 类公式是表格编辑器的分水岭 | 中-高 | P0 |
| 3 | **表格编辑引擎补强** | 缺排序/填充柄/TSV 粘贴铺开/宽表预览 → 扩 TableAction 枚举+纯函数+三处 UI 复用 | 任务书核心；扩展点清晰（markdownTable.ts:64-77） | 中 | P0 |
| 4 | **WikiLink 重命名/移动引用同步** | rename 只改文件系统、引用全部断链 → 索引同步+打开标签路径修正+引用批量改写（确认弹窗+dry-run） | 知识库规模化阻断点；不修复则图谱/反链/Database 全建在沙上 | 中-高 | P0（建议提前） |
| 5 | **安全修复包** | S1 凭证明文/S2 签名可跳过/S3 权限/N1 三个覆盖写命令无授权根校验 → fail-closed 修复 | 数据泄露面；N1 是本轮新发现的高危缺口 | 低-中 | P0 |
| 6 | **图片资源管理** | 无拖拽导入/无灯箱/无资源面板/路径修复缺失 → 拖拽导入+资源面板+缺失报告+批量路径修复+灯箱+WebP 优化 | 任务书核心；导入链已 A-，管理面 D | 中 | P1 |
| 7 | **知识图谱（局部+全局）** | 静态圆环 SVG → 局部图谱（当前文档 1 跳）+全局交互增强（缩放/悬停/过滤） | 任务书核心；局部图谱先行可低成本见效 | 中 | P1 |
| 8 | **Database 基础查询** | 纯 UI 筛选 → TABLE/LIST/TASK/FROM/WHERE/SORT/LIMIT 白名单查询+属性列配置+单元格写回 | 任务书核心；MetadataIndex.query 已有雏形 | 中 | P1 |
| 9 | **PDF/长图导出质量** | 页码 counter(page) 失效+长图固定高度裁切 → footerTemplate 修复+自适应高度长图+（评估后）书签/TOC 页码 | 用户可感知缺陷；专业导出门槛 | 中（书签高） | P0 修缺陷/P1 增强 |
| 10 | **专注写作+打字机+大纲 scrollspy+性能基础** | 打字机/阅读进度零实现、大纲无 scrollspy、文件树无虚拟化 → 补齐写作模式+复用 [data-source-line] 锚点+文件树窗口化+SSE O(n²) 修复 | 任务书核心；成本分散但单项低 | 中 | P1 |

> 详细分期、工程量与回滚方案见 `docs/implementation/IMPLEMENTATION_ROADMAP.md`。

---

## 五、技术风险与安全发现汇总

### 5.1 安全发现（P0 修复包）

| ID | 严重度 | 发现 | 证据 | 修复方向 |
|---|---|---|---|---|
| S1 | 高 | 凭证明文落盘（AI key/WebDAV 密码/S3 secret/Cloudinary secret 经 to_string_pretty 写 settings.json；get_settings 全量回传前端） | commands.rs:384-401/594-607/628-635 | OS keychain/DPAPI；前端只收脱敏值 |
| S2 | 高 | 转换器签名可静默跳过（公钥环境变量缺失时 verify_signature 返回 Ok） | converter.rs:175-185/203-218 | fail-closed（无公钥拒绝安装） |
| S3 | 中 | mcp_bridge.json（端口+token）无 0600 | mcp/mod.rs:98-102 | set_permissions 0600（参照 clients.rs:394-397） |
| S4 | 中 | assetProtocol scope `**` | tauri.conf.json:36-38 | 收紧到文档目录模式 |
| N1 | 高（新发现） | save_file_bytes/save_file_content/save_file_content_checked 无 ensure_fs_authorized | commands.rs:1046/1080/1106 | 补授权根校验，与 create/delete/rename/copy 对齐 |
| N2 | 低中（新） | shell:allow-open 正则允许 file:/// | tauri.conf.json plugins.shell | 收紧为 https?/mailto/tel |
| N3 | 低（新） | capabilities 重复权限条目+fs 插件权限宽无 scope | capabilities/default.json | 去重；移除未用 fs 权限或加 scope |
| S5 | 中 | AI key 每次请求回传前端 | aiStore.ts:1531 | 随 S1 一并治理 |
| S6 | 中 | is_hard_denied 关键词黑名单可绕过 | agent/mod.rs:1382-1446 | 白名单化/路径级校验 |

### 5.2 性能风险

1. SSE O(n²)（client.rs:1696-1698）——大响应下 CPU 抖动。
2. 文件树无虚拟化（Sidebar.tsx:832）——1000+ 文件目录性能悬崖。
3. 知识索引全量串行扫描（knowledgeIndex.ts:63-110，MAX_SCAN_FILES=3000 截断，纯内存无持久化）——重启重扫，1000+ 文件堪忧【推断】。
4. webdav 31 处同步 fs（spawn_blocking 内，尚可但不匹配 tokio 全量依赖）。
5. recovery 单 JSON 全量重写（最坏 32MB 同步写）。
6. 撤销栈每 tab 200 条全文快照/8MB——多 tab+大文档内存可观（已有 trim 缓解）。

### 5.3 已确认 Bug/缺陷

1. exportTemplates.ts:52 `counter(page)` 失效——PDF footer 渲染"第 页"缺数字【推断高置信】。
2. ImageExportDialog 固定高度 overflow:hidden 裁切长文档【已确认】。
3. 重命名/移动不更新 WikiLink 引用（知识库阻断点）【已确认】。
4. WYSIWYG 表格写回整表规范化（局部例外于逐字保留原则）【已确认代码】。
5. Monaco 双加载路径不一致（monacoLoader 边界被 Editor.tsx 静态 import 绕过）【已确认】。
6. HTML/PDF 导出双重 @page margin 语义混乱【推断需实测】。
7. WysiwygEditor.tsx:531 window.alert 阻塞弹窗【已确认】。
8. 两条 PDF 导出路径并存维护分叉【已确认】。
9. image/custom.rs 死代码【已确认】。
10. media.ts:41 拖放注释失实（无消费者）【已确认】。

### 5.4 架构风险（改造时须遵守）

1. **主题 ID 语义不可破坏**：DESIGN.md Don't 明示不改主题名称/用户配置；12 套现有 id 与 settings.json 存量值必须向后兼容（新引擎用"稳定 id+迁移别名"，apply.ts:34-35 已有迁移先例）。
2. **Monaco rgba 陷阱**：toMonacoColor 归一化必须保留（rgba 会被判非法回退纯红）。
3. **CSP 约束**：外置主题 CSS 只能走 style 标签或行内变量注入（禁 inline script）。
4. **明暗双轨**：新引擎引入 [data-theme] CSS 块须与 JS 注入优先级测试（main.css:128 深色块可能污染）。
5. **导出模板 localStorage 键** `zeditor.export-template` 存量选择不可破坏。
6. **消毒入口唯一**：新功能渲染 Markdown 必须走 renderMarkdownToHtml（html:true 依赖它）。
7. **不整体替换 Monaco/WYSIWYG**（任务书硬约束）；表格公式禁止 eval/Function（项目已有 markdownLint 等纯函数先例可参照）。
8. **双运行时**：新功能考虑非 Tauri 浏览器模式降级。

---

## 六、P0/P1 优先级矩阵

### P0（本轮必做，按依赖排序）

| # | 工作项 | 收益 | 复杂度 | 风险 | 主要落点 |
|---|---|---|---|---|---|
| P0-1 | 安全修复包 S1-S4+N1-N3 | 阻断数据泄露面 | 低-中 | 低 | commands.rs/mcp/tauri.conf/capabilities |
| P0-2 | Theme Engine 核心（manifest 格式+加载器+目录扫描+id 稳定+校验回退） | 主题成为用户资产 | 中 | 中（id 兼容） | 新 src/themes/loader.ts+Rust 主题目录+theme-boot.js 白名单 |
| P0-3 | 四套基础主题（Ocean Blue/Midnight/Paper/Blue Topaz）各明暗+export.css | 任务书核心交付 | 中 | 低 | themes/builtin/*（Blue Topaz 需扩展 --md-h1..h6 token） |
| P0-4 | 主题设置面板（声明式设置项+即时预览+持久化+恢复默认+导入导出+SHA-256） | 任务书核心交付 | 高 | 中 | settings.json theme_overrides+SettingsPanel 外观 tab |
| P0-5 | UI/编辑器/导出主题统一（导出跟随当前主题开关） | 三端一致 | 中 | 低 | exportTemplates.ts 注入主题 token 子集 |
| P0-6 | 表格公式引擎（独立纯函数解析器，禁 eval；SUM/AVERAGE/MIN/MAX/COUNT+四则；依赖计算/循环引用检测/增量重算；结果不破坏原始 Markdown） | 任务书核心交付 | 中-高 | 低 | 新 src/utils/tableFormula.ts+markdownTable.ts+渲染层 |
| P0-7 | 表格编辑引擎补强（排序/TSV-Excel 粘贴铺开/宽表预览） | 任务书核心交付 | 中 | 低 | markdownTable.ts 扩 TableAction 枚举+三处 UI 复用 |
| P0-8 | Markdown/WYSIWYG/阅读模式优化（表格写回规范化收口/WYSIWYG 查找替换评估/alert 弹窗替换） | 一致性 | 中 | 中 | blockSerialize.ts/WysiwygController |
| P0-9 | 长图裁切缺陷修复（自适应高度+分段） | 用户可感知缺陷 | 低 | 低 | ImageExportDialog.tsx |
| P0-10 | PDF 页码修复（footerTemplate 透传+移除失效 counter(page)+关闭 URL 泄露） | 用户可感知缺陷 | 中 | 中（需核实 CDP 透传） | pdf/chrome.rs+exportTemplates.ts |
| P0-11 | 基础性能与回归测试（主题切换/表格计算/渲染管线基准+测试挂载） | 质保 | 中 | 低 | tests/+scripts/ |

### P1（本轮必做，P0 后按序）

| # | 工作项 | 收益 | 复杂度 | 风险 | 主要落点 |
|---|---|---|---|---|---|
| P1-1 | WikiLink 重命名/移动引用同步（索引同步+打开标签路径修正+引用批量改写带确认） | 知识库 cornerstone | 中-高 | 中（误伤风险需确认弹窗） | Sidebar.tsx/commands.rs/knowledgeIndex.ts |
| P1-2 | 局部知识图谱（当前文档 1 跳+悬停高亮+缩放）+全局图谱交互增强 | 任务书核心 | 中 | 低 | GraphView.tsx 重构 |
| P1-3 | Database 基础查询（TABLE/LIST/TASK/FROM/WHERE/SORT/LIMIT 白名单） | 任务书核心 | 中 | 低 | DatabaseView.tsx+MetadataIndex.query 扩展 |
| P1-4 | Frontmatter 属性管理增强（属性卡动态化+类型识别+筛选） | 任务书核心 | 中 | 低 | PropertiesView.tsx+updateFrontmatter |
| P1-5 | 图片本地资源管理（拖拽导入+资源面板+缺失报告+路径批量修复+灯箱） | 任务书核心 | 中 | 低 | Editor/WysiwygEditor drop 处理+新 AssetPanel+linkCheck 消费 |
| P1-6 | 图片优化（WebP 转换/压缩/尺寸调整，本地处理+原图保留） | 任务书核心 | 中 | 低 | 依赖决策（sharp 提为依赖或 Rust image crate） |
| P1-7 | 专注写作+打字机模式+阅读进度 | 任务书核心 | 中 | 低 | workspaceMode 扩展+Monaco revealOffset |
| P1-8 | 大纲优化（scrollspy+搜索+层级折叠） | 任务书核心 | 低-中 | 低 | ImmersiveOutline/OutlinePanel 复用 [data-source-line] |
| P1-9 | PDF 书签/TOC 页码（两遍导出或 PDF outline 注入——先评估再投入） | 专业导出 | 高 | 高 | pdf/ 模块（Morz macOS/Linux 也无书签，有行业先例可接受降级） |
| P1-10 | DOCX 增强（图片对齐/图注/Callout/块公式转图） | 专业导出 | 低-中 | 低 | docxExport.ts（不换库） |
| P1-11 | 跨平台兼容与性能（文件树虚拟化/SSE O(n²)/macOS 回收站补齐/索引持久化） | 任务书核心 | 中-高 | 中 | Sidebar/client.rs/recycle.rs/knowledgeIndex.ts |
| P1-12 | 图片管线统一抽象（ImageSource 接口层收敛四套实现） | 架构还债 | 中 | 中 | services/ |

### 明确不做（P2 暂缓，见第九节）

---

## 七、具体文件修改清单（第一阶段 = P0-2/P0-3/P0-5 主题引擎基础）

**新增文件**：
- `src/themes/loader.ts` —— manifest 解析/校验（id 稳定性规则/损坏回退）
- `src/themes/schema.ts` —— 主题设置项声明式 schema（Style Settings 等价物）
- `themes/builtin/ocean-blue/{manifest.json,light.css,dark.css,export.css}`
- `themes/builtin/midnight/{manifest.json,light.css,dark.css,export.css}`
- `themes/builtin/paper/{manifest.json,light.css,dark.css,export.css}`
- `themes/builtin/blue-topaz/{manifest.json,light.css,dark.css,export.css,export-settings.css}`
- `tests/themeLoader.test.ts`、`tests/themeTokens.test.ts`

**修改文件**：
- `src/themes/index.ts` —— 12 套 legacy 主题保留为内置回退；新旗舰对注册为文件主题；SYNTAX_TO_CODE_VAR 管道不动
- `src/themes/apply.ts` —— 扩展未知 id 迁移（"未知 id→旗舰+记录日志"）+恢复默认入口
- `public/theme-boot.js` —— validThemes 白名单扩展（★必须与 loader 同步）
- `src/themes/monaco.ts` —— toMonacoColor 归一化保留；新增 --md-h1..h6 markdown 层 token 派生
- `src/components/Settings/SettingsPanel.tsx` —— 外观 tab：主题选择卡（三色点预览）+主题设置⚙+恢复默认+导入导出入口
- `src/utils/appearanceSettings.ts` —— theme_overrides 持久化结构
- `src/utils/exportTemplates.ts` —— applyExportTemplate 增加"应用当前主题 token"选项（注入 --code-*/accent/text/border 子集）；移除失效 counter(page)
- `src/components/MenuBar/MenuBar.tsx` —— 导出菜单主题开关联动
- `src-tauri/src/commands.rs` —— 主题目录扫描命令（复用 app_config_file 模式 :596）；主题导入 SHA-256 校验
- `src/styles/main.css` —— .preview-document 增加 --md-h1..h6 映射（Blue Topaz 标题梯度）
- `DESIGN.md` —— 主题契约文档化（核心+派生变量分层，主题作者契约）

**不改**：Monaco/WYSIWYG 内核、文件保存链路、AI/MCP 协议、12 套 legacy 主题 id、现有 localStorage 键。

---

## 八、性能与测试计划（基准先行）

**测试基线**（改造前记录，改造后对比）：
1. 大文档：1MB/5MB Markdown 打开+编辑响应+渲染耗时（复用 scripts/ 现有 7 个 benchmark）
2. 主题：12+4 套连续切换耗时、首帧色差（theme-boot 路径）、Monaco 主题同步
3. 表格：1000 单元格表+公式重算耗时
4. 图谱：500+ 节点渲染帧率
5. 工作区：1000+ 文件树展开（虚拟化前后对比）
6. 索引：3000 文档扫描（增量 vs 全量）
7. 图片：100 张批量导入/转换
8. IPC：workspace_search/知识索引调用开销

**回归清单**（每阶段改造后执行）：npm test（167 文件）+cargo test（221）+lint+build+主题完整性验证（新增 verify-theme-*.mjs 脚本，挂入 scripts/ 文化）+手工验收（任务书验收标准 17 条对应项）。

**平台验证**：Windows 完整功能验收（主力）；macOS/Linux 架构性兼容检查（文件路径/字体/快捷键/剪贴板/图片路径/导出）；三平台导出文件用 Word/WPS 实测（DOCX）。

---

## 九、P2 暂缓功能清单及不实施原因

| 功能 | 暂缓原因 | 架构预留 |
|---|---|---|
| 主题市场 | 需注册表基建（schema 校验/签名分发/审核/版本管理），Zeditor 无现成 registry；任务书明确排除 | manifest.id 锚点+SHA-256 校验+themes/custom 目录已为未来分发留接口 |
| 社区主题发布/分发 | 同上；且涉及账户体系与内容审核，超出本地编辑器定位 | 导出/导入主题文件即为最小分发单元 |
| 在线主题下载/更新 | 依赖市场基建；引入网络依赖违背本地优先 | loader 已分离"本地目录"与"未来远程源" |
| 第三方主题商城 | 商业/生态决策，未定 | — |
| 高级 DQL | 任务书明确仅基础查询；完整查询语言工程量大且 Morz 自身也只做子集 | MetadataIndex.query 白名单字段设计可渐进扩展 |
| 完整 Obsidian Dataview 兼容 | Dataview 语义庞大（dataviewjs/内联字段/多源），兼容承诺风险高 | Database 查询层独立于视图，未来可加方言 |
| 超出需求的高级插件生态 | 当前声明式插件安全边界是资产；真代码插件需沙箱/权限/签名全新架构决策（handoff 文档已明确"不要主 WebView 执行第三方 JS"） | pluginManifest 白名单结构+ed25519 基建可复用 |
| Android/PWA 平台 | 任务书范围 Win/mac/Linux | Tauri 架构本身可扩展 |
| 静态站发布/工作区备份 zip | 超本轮核心范围 | — |
| 应用锁/生物识别 | 超本轮范围 | — |

---

## 十、审计结论

Zeditor 工程成熟度明显高于典型个人项目：原子写、CAS 版本、回收站先记账后删除、搜索代际取消、声明式插件白名单、34 个验证脚本、强制 release notes 发布门禁，都是主动设计的痕迹。与 Morz 的差距**不在底座而在外围**：主题的用户资产化、表格计算层、知识管理闭环（重命名同步/图谱/查询）、图片资源管理、导出专业度（PDF 页码/书签、长图分页）。

主要风险集中在：①既有 4 个 P0 安全项+新发现 N1 授权根覆盖缺口；②体验债（文件树无虚拟化、无会话恢复、长图裁切、PDF 页码失效）；③结构债（commands.rs 巨型文件、工作区状态错位、图片管线四套各自为政）。

所有 P0/P1 工作项均可在既有架构上增量实现，无需推倒重写；表格公式、主题引擎、查询语言均有清晰的纯函数扩展点（markdownTable.ts TableAction 枚举、themes/ 注入管道、MetadataIndex.query）。

**下一步**：实施计划、主题系统详细设计、工程量估算、风险与回滚方案见 `docs/implementation/IMPLEMENTATION_ROADMAP.md`；等待确认后进入第一阶段代码改造。

---

*审计执行：lead（汇总）+ theme-ui-audit / editor-md-audit / knowledge-audit / content-tools-audit / platform-eng-audit（五条专项线，全程只读）。证据索引见各模块 file:line 引用。*
