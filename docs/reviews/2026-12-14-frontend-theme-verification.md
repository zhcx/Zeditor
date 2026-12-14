# Zeditor 前端 & 主题审计核验汇总（2026-12-14）

- 生成时间：2026-12-14 17:02（Asia/Shanghai）
- 依据：`docs/reviews/2026-12-14-audit-handoff-v2.md` §4「下一轮第 1 步」——补齐前端 `[高]` 与主题 P0/P1/P2 的逐项状态核验
- 输入（5 份逐项核验，均为只读复核）：
  - `docs/reviews/audit-2026-12-14/verify-fe-state-app.md` — audit-fe-state-core / audit-fe-state-services / audit-fe-app-chrome，15 条 `[高]`
  - `docs/reviews/audit-2026-12-14/verify-fe-editor-wysiwyg.md` — audit-fe-editor / audit-fe-wysiwyg / audit-fe-ui-dialogs，16 条 `[高]`
  - `docs/reviews/audit-2026-12-14/verify-fe-features.md` — fe-settings-export / fe-chatbot-ai-i18n / fe-knowledge-workflow，17 条 `[高]`
  - `docs/reviews/audit-2026-12-14/verify-fe-utils.md` — fe-utils-markdown-p1 / fe-utils-markdown-p2 / fe-utils-workflow-knowledge / fe-utils-misc-infra，17 条 `[高]`
  - `docs/reviews/audit-2026-12-14/verify-theme.md` — `docs/reviews/2026-12-13-audit-handoff.md` §4.1 主题 14 条（P0/P1/P2）
- 状态口径：**FIXED**＝原问题已完整消除；**PARTIAL**＝主路径已修、仍有可复现缺口；**OPEN**＝未见修复。逐条证据与行号见各分报告。

---

## 1. 合并统计（前端 + 主题，共 79 条）

| 组 | 核验文件 | 条数 | FIXED | PARTIAL | OPEN |
|---|---|---:|---:|---:|---:|
| 前端状态与核心应用 | verify-fe-state-app.md | 15 | 10 | 5 | 0 |
| 编辑器 / Wysiwyg / Ui-Dialogs | verify-fe-editor-wysiwyg.md | 16 | 7 | 6 | 3 |
| 前端功能组（settings/export、chatbot、knowledge） | verify-fe-features.md | 17 | 15 | 2 | 0 |
| 前端 utils | verify-fe-utils.md | 17 | 11 | 6 | 0 |
| 主题系统（P0/P1/P2） | verify-theme.md | 14 | 7 | 4 | 3 |
| **合计** | — | **79** | **50** | **23** | **6** |

Rust 侧沿用 `docs/reviews/2026-12-14-audit-handoff-v2.md` §3（已 100% 逐行核验，**不再重复列出**）：
`[高]` 40 条 = **10 FIXED / 22 PARTIAL / 8 OPEN**；MCP `[中]` #2–#5 = **3 FIXED / 1 OPEN**（R9-M5）。

**全量残余（待处理）＝ 前端+主题 29 条（23 PARTIAL + 6 OPEN）＋ Rust 30 条（22 PARTIAL + 8 OPEN）＋ MCP 1 条 = 60 条。**

---

## 2. 前端与主题残余 `OPEN / PARTIAL` 全量清单（29 条）

### 2.1 前端状态与核心应用 — verify-fe-state-app.md（5 条，均为 PARTIAL）

| 编号 | 状态 | 未关闭缺口 |
|---|---|---:|
| C1 | PARTIAL | `src/stores/aiStore.ts:1565-1570` 的 `finally` 仍在 `await invoke('ai_chat_streaming')` 返回后立刻 `unlisten()`（未等 `ai-chat-done` 事件）；尾包时序未改、未运行验证。 |
| C4 | PARTIAL | `src/stores/aiStore.ts:1270-1273` 的新鲜度 slice 比较只在 replace 分支；insert 分支（1251-1257）未比较 `latestState.content`，同 tab 文档变过仍可能按旧 insertAt 应用。 |
| S4 | PARTIAL | `src/stores/agentStore.ts` 无 diff：initialize 无 in-flight 去重、selectSession / refreshChanges / loadModels 无序列守卫、newSession 仍无条件（只修了 webdavStore / s3Store 的 `listenInitializing`）。 |
| S5 | PARTIAL | `src/services/knowledgeIndex.ts:47` 的 `upsert()` 仍 `cancelActiveScan()`（任意编辑仍中止全库扫描）；有 nextActive 时也未清旧索引（`knowledgeStore.ts:86-92` 的 nextActive 重扫已加）。 |
| A4 | PARTIAL | `src/App.tsx:97-113` 的 `syncNativeWindowChrome` macOS 窗口底色 IPC 竞态未改；菜单无 `'system'` 主题项可选。 |

### 2.2 编辑器 / Wysiwyg / Ui-Dialogs — verify-fe-editor-wysiwyg.md（9 条：6 PARTIAL + 3 OPEN）

| 编号 | 状态 | 未关闭缺口 |
|---|---|---:|
| E3 | PARTIAL | `src/components/Editor/Editor.tsx:1773` 的 `.selection-toolbar` 全局 `onMouseDown.preventDefault()` 无 target 判断，React portal 合成事件仍冒泡 → 模态框内 `<input>` 聚焦仍被阻。 |
| E5 | PARTIAL | `src/components/Editor/SecondaryEditor.tsx:127` 仍 `model.setValue(content)`，清空撤销栈且未接 `documentHistory`。 |
| E6 | PARTIAL | `src/components/Editor/Editor.tsx:1208-1233` 斜杠菜单分支仍无 isComposing / keyCode 229 守卫。 |
| W5 | PARTIAL | `src/components/Wysiwyg/WysiwygEditor.tsx:1350` 的 key 仍 `${index}:${kind}`；`BlockSourceEditor.tsx:21` 的 `useState(source)` 不随 source 更新；366-368 保存绕过 `flushSourceDrafts` 冲突确认。 |
| W7 | PARTIAL | `src/components/Wysiwyg/WysiwygEditor.tsx:1024` 仍放行 `input.data===null` 的非字符删除；行内语法平衡未修。 |
| D2 | PARTIAL | `src/components/FileConflict/FileConflictDialog.tsx:72` 的 reload 无确认；`appStore:1274` 先 `documentHistory.clear()`；reload/saveCopy 错误走 toast 未进 dialog error。 |
| W4 | OPEN | image attrs 仍丢宽高；footnote 仍丢 `fields.content`；删 link 仍误删正文；`handleInlineClick` 未先 flush。 |
| W6 | OPEN | `blockSerialize.ts:234` 仍把 `<br>` 换成空格；`handleSurfaceInput` 仍接收 table 块。 |
| D3 | OPEN | `PresentationView` 未改：cleanup 直接 `deck.destroy()`，无 initialized 等待与主站清理。 |

### 2.3 前端功能组 — verify-fe-features.md（2 条，均为 PARTIAL）

| 编号 | 状态 | 未关闭缺口 |
|---|---|---:|
| A1 | PARTIAL | `SettingsPanel.tsx:2014-2023` 的 `history_retention_days` 与 `2040-2049` 的 `refresh_interval_seconds` 仍 `parseInt(...) || 30/5`，无 `Number.isFinite` 或范围钳制（对应 `commands.rs:159-165` 的 `u32` 字段）；负值/越界仍能让整包 `save_settings` 失败。其余 7 个 number 输入与 Rust 4 个 EditorSettings 字段已修。 |
| B5 | PARTIAL | `AgentPanel.tsx:193-203` 的 `resumeSession` 无 loading 守卫；`ChatSelectMenu.tsx:72-89` 的选项按钮无 `disabled`、`open` 不在 disabled 时清零（只禁了 trigger）→ 已展开菜单仍可触发 `selectSession`。 |

> 旁注：`TasksView.tsx:55` 返回对象带 `isModified: false` 字段，而 `AppState` 无此字段（未跑 tsc，可能类型报错）。不影响本项判定。

### 2.4 前端 utils — verify-fe-utils.md（6 条，均为 PARTIAL）

| 编号 | 状态 | 未关闭缺口 |
|---|---|---:|
| P2-1 | PARTIAL | `src/utils/safeHtml.ts:30-34` 未设 `ALLOW_DATA_ATTR: false`；任意 `figure[data-zeditor-video-src]` 仍可触发 iframe 重建（仅 URL 白名单兜底）。 |
| P2-2 | PARTIAL | `<svg>` 内的 `<style>` 仍保留（`closest('svg')` 放行）；`FORBID_TAGS` 未含 `image` / `feImage`。 |
| P2-4 | PARTIAL | `src/utils/htmlToMarkdown.ts:196` 删标签早于 `:199` 的 `decodeEntities` → `&lt;img …&gt;` 仍会还原为原始 HTML 标签。 |
| P2-5 | PARTIAL | 行内 strong/em/del 正则仍 O(N²)：2000/4000/8000 → ~8/35/131ms（`nestedListMatch` 已修）。 |
| WF-2 | PARTIAL | `src/utils/linkPreview.ts:75-77` 的 `/\server/share` 经 `replace(/\\/g,'/')` 变 `//server/share` 后被当绝对路径返回；`:164-166` catch 缺 `pending !== localPath` 校验。 |
| WF-4 | PARTIAL | `src/utils/aiGenies.ts` 的 CRLF 段切分在 head 落于 `\n\n` 分隔符中段时 `start=0` / `end=doc.length`，仍返回全文。 |

### 2.5 主题系统 — verify-theme.md（7 条：4 PARTIAL + 3 OPEN）

| 编号 | 状态 | 未关闭缺口 |
|---|---|---:|
| 4 | PARTIAL | `src/themes/colorTokens.ts:33-36` 的 `mixColors` 非 hex 仍 `return first` 静默透传（`withAlpha` 已加告警回退）。 |
| 7 | PARTIAL | 只改了 `DESIGN.md:6-24`；`docs/design/DESIGN_TOKENS.md:11-27`、`docs/design/THEME_SYSTEM_DESIGN.md:41-44` 仍是旧色值。 |
| 8 | PARTIAL | `docs/design/THEME_SYSTEM_DESIGN.md:60` 仍写「10 项」；`KEY_TOKENS` 未覆盖 `overlay-bg`、`font-reading`。 |
| 9 | PARTIAL | 仍剩 `#475569` / `#2563eb` / `#1d4ed8` 等；`main.css:7336` 的 `#ef6840`；`markmap-viewer.css:101-104`、`comfort.css:127` 未改。 |
| 12 | OPEN | ThemeSettingsControls 不支持 rgba alpha，也未标注「由基础色派生，不可单独编辑」。 |
| 13 | OPEN | builtin light/dark `export.css` 仍是空占位，manifest 仍含 `"export": "export.css"`。 |
| 14 | OPEN | alias 冗余（`--info-color` / `--text-color` / `--bg-app` / `--bg-shell`）未评估未处理。 |

### 2.6 Rust 侧残余（引用，勿重核）

见 `docs/reviews/2026-12-14-audit-handoff-v2.md` §3.2 / §3.3：

- `OPEN`（8 高 + 1 MCP 中）：`R1-H5`、`R2-H3`、`R3-H4`、`R3-H6`、`R3-H7`、`R4-H3`、`R7-H4`、`§4.2-H1`、`R9-M5`。
- `PARTIAL`（22 高）：见 v2 §3.3 表（R1-H2/H3/H6、R2-H1/H2/H4/H5/H6/H7、R3-H1/H5、R4-H1/H2/H4、R5-H3、R7-H1/H2/H3/H5/H6/H7、R9-H1）。

---

## 3. 建议修复批次（仅为建议，须经你确认后才动手）

v2 §5 把前端残余归在「批次 C（前端残余 `[高]` 与主题残余 P0/P1/P2）」。建议把批次 C 再分三小批，先做 C-A：

| 小批 | 主题 | 条目 |
|---|---|---|
| **C-A** | 安全 / DoS（5） | `P2-1`、`P2-2`、`P2-4`、`P2-5`、`WF-2` |
| **C-B** | 数据完整性与并发稳定性（12） | `C1`、`C4`、`S4`、`S5`、`A4`、`E5`、`W5`、`W7`、`D2`、`D3`、`A1`、`B5` |
| **C-C** | 体验 / 文案 / 设计一致性（12） | `E3`、`E6`、`W4`、`W6`、`WF-4`、主题 `4`、`7`、`8`、`9`、`12`、`13`、`14` |

Rust 批次 A / B 沿用 v2 §5 的原清单。

---

## 4. 备注

- 本轮 5 份核验均为**只读静态复核**（读源码 + `git diff`），未修改任何源码，未运行 build / test / npm / cargo；行号为当前工作区行号。
- 全仓门禁基线见 v2 §2（2026-12-14 16:26 全绿：`npx tsc -b`、`npm run lint`、`verify-theme-engine 11/11`、`npm test 1186 passed`、`cargo test --locked 310 passed`、`cargo clippy --all-targets`）；本轮未复跑。
- 若改 `src/themes/index.ts` 等主题数据 → 须重跑 `node scripts/generate-theme-data.mjs` + `node scripts/verify-theme-engine.mjs`。
- **下一步（v2 §5 第 2 步）**：请用户确认上表的修复范围与优先级；确认后再进入分批次修复，尚未动手。
