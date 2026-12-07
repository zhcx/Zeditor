# Zeditor 已知问题与延后项（Known Issues）

> 阶段 11 文档收尾。汇总 P0/P1 升级中**明确延后**、**评估降级**、**NOT RUN** 与**既有技术债**项，供后续批次处置。

## 1. 明确延后为后续批次

| 项 | 来源阶段 | 说明 | 处置建议 |
| --- | --- | --- | --- |
| 表格写回规范化收口 | 阶段 4 | `blockSerialize.ts:237-241` 整表重排问题 | 专门批次（需深调研整表语义） |
| WYSIWYG `window.alert`/`confirm` 替换 | 阶段 4 | `WysiwygEditor.tsx:531/535` 同步循环内，替换需 async 重构 | 专门批次（避免贸然重构输入流） |
| 文件树虚拟化 | 阶段 10 | `Sidebar.tsx:864-900 renderNodes` 递归全量无虚拟化（懒加载已缓解） | 专门性能批次 + 基准（高回归风险） |
| 知识索引持久化 | 阶段 10 | `knowledgeIndex.ts` 纯内存重启重扫（`MAX_SCAN_FILES=3000` 截断） | 专门批次（陈旧失效策略） |
| Database 单元格回写 | 阶段 6d | 点击单元格写回（只读查询已实现） | 专门批次（写盘语义复杂化） |
| 图片重命名/替换 | 阶段 7b | 资源面板仅列表+预览+插入+删除 | 专门批次 |
| 每日笔记模板配置 | 阶段 6 | `createDailyNote` 固定模板 | 后续增强 |
| 主题市场/在线分发（P2） | 全程 | 仅登记不实施 | P2 暂缓（任务书硬约束） |

## 2. 评估后降级（有行业先例）

| 项 | 来源阶段 | 降级原因 | 现状 |
| --- | --- | --- | --- |
| PDF 书签/TOC 页码 | 阶段 9 | Chrome `PrintToPdf` 无 outline 参数；注入需重 PDF 后处理依赖 + 脆弱 heading→page 映射 | 保留体内 TOC；页码修复（footerTemplate）仍做。Morz macOS/Linux 亦无书签（先例可接受） |
| DOCX Callout | 阶段 9 | 净新功能需预览/编辑器/DOCX 三端一致（无 GitHub alert 插件） | 当前 `> [!NOTE]` 渲染为普通 blockquote |
| 块公式转 Word 公式 | 阶段 9 | 需 KaTeX→image 渲染基础设施 | 保留 TeX 原文 + warning（诚实可编辑） |

## 3. NOT RUN（需真机/其他平台）

| 项 | 说明 |
| --- | --- |
| 运行时真机冒烟 | 主题切换/图谱交互/重命名确认弹窗/查询条/属性卡编辑/scrollspy/打字机/阅读进度——无 headless 环境，需运行应用手工演练 |
| 三平台 Word/WPS 导出实测 | 需 Windows/macOS/Linux 真机 + Microsoft Word/WPS |
| macOS 回收站 | `recycle.rs` 原生 list/restore 仅 Win+Linux，macOS 降级"请使用系统废纸篓"；需 macOS 平台代码 |
| macOS/Linux 平台行为 | 本机 Windows；macOS 适配层（`macos.css`/`theme-boot.js data-platform`）未实机验证 |

## 4. 既有技术债（审计发现，未在本轮处置）

| 编号 | 严重度 | 说明 |
| --- | --- | --- |
| S2 | 高 | 转换器签名可静默跳过（`CONVERTER_MANIFEST_PUBLIC_KEY` 未设时 `verify_signature` 返回 Ok，`converter.rs:175-185`）——建议 fail-closed |
| S4 | 中 | `assetProtocol.scope ["**"]` 通配（`tauri.conf.json`）——建议收紧 |
| S5 | 中 | AI key 每次 `ai_chat_streaming` 回传前端（`aiStore.ts:1531`） |
| S6 | 中 | `is_hard_denied` 关键词黑名单可绕过（`agent/mod.rs:1382-1446`） |
| S7 | 低中 | fs 能力偏宽（`capabilities/default.json`，3 处前端直用 plugin-fs） |
| S8 | 低 | 无 PR CI（仅 tag push/workflow_dispatch）；`npm audit` 网络故障静默放行 |
| N2 | 中 | `shell:allow-open` 正则允许 `file:///`——建议收紧 https?/mailto/tel |
| — | 中 | webdav 31 处 `std::fs` 在 async、0 处 `tokio::fs`；`commands.rs` 75 处 `std::fs` 在 pub async fn |
| — | 中 | SSE 假流式旧路径 `ai_streaming`（`client.rs:1865-1933` 收完再 emit，无取消） |
| — | 低 | `Result<_,String>` ~400 处无结构化错误；`is_transient_ai_error` 中文关键词匹配 |
| — | 低 | 常量双份（`documentFormats.ts` ↔ `main.rs` OPENABLE_TEXT_EXTENSIONS 需人工同步） |
| — | 低 | `image/custom.rs` 90 行死代码（`mod.rs` 未声明） |
| — | 低 | `presentation.css` 26 处硬编码色、`WorkflowCanvas` 26 + `WeChatExportDialog` 30 hex（不接主题） |
| — | 低 | `main.css` 156 处变量外颜色字面量 + 明暗双轨死代码 |

## 5. P2 暂缓清单（任务书硬约束，仅登记不实施）

- 主题市场、社区主题发布/分发、在线主题下载/更新、第三方主题商城。
- 高级 DQL、完整 Obsidian Dataview 兼容。
- 超出需求的高级插件生态。

**不实施原因**：任务书明确「P2 仅可在架构上留扩展兼容性，不得开发」「不得列入本轮验收」。主题 manifest/registry 结构、查询语言白名单字段、插件声明式权限均为 P2 预留扩展点，未实现 P2 功能。

## 6. 回滚指引

- 每工作项应独立 commit（当前累积未提交，建议提交时按阶段拆分）。
- 模块自包含：主题 loader/schema 为新增层（删除即回退 `apply.ts`）；表格公式纯函数独立可删；查询语言独立视图层。
- 配置向后兼容：`settings.json` 扩展字段全可选（`theme_overrides` 缺省=无覆盖），旧版读新配置不报错。