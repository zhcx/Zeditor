# 其余 9 个 Store + `services/` + `hooks/` 全量只读审计报告

## 审计范围
全量通读 27 个文件（9 个 store + 16 个 service + 2 个 hook）。

## 发现清单（共 12 条）

### 1. `[高]` `webdavStore.ts` / `s3Store.ts:47-66,103-108,119-130` — `setCurrentDocument` 把本地路径写入 `documentId`（后端发 24 位 SHA-256），导致 WebDAV/S3 同步状态事件全部被静默丢弃；`loadDocuments` 报错写入 `error` 而弹窗读 `historyError`
### 2. `[高]` `documentInsertion.ts:14-29`（`imageAssets`/`mediaAssets`）— 先快照旧 `tab.content` 再调 `editor.getValue()`（WYSIWYG 内会 flush 返回新文），导致 `===` 恒假，走 `else` 分支用旧 `tab.content` 反向覆写丢失刚输入的正文
### 3. `[高]` `useTabClose.ts:17-64` — 关标签前未调 `flushPendingEdits()` 致 WYSIWYG 编辑静默丢失；保存取消先于 `epoch` 校验误关新弹窗；外部冲突时 `UnsavedChangesDialog` 与 `FileConflictDialog` 重叠卡死
### 4. `[高]` `agentStore.ts:96-108,135,169-173,184-212,221-229,292-297,320-335`（及 `webdavStore`/`s3Store:86-92`）— 并发 `initialize` 致 Tauri 监听器泄漏与重复事件；后台会话劫持 `newSession()` 时间线；`selectSession`/`refreshChanges`/`loadModels` 乱序覆写且切回等待审批会话丢失审批卡片
### 5. `[高]` `knowledgeIndex.ts:32-41,63-110` & `knowledgeStore.ts:79-120` — 任意编辑触发 `upsert()` 静默中止全库扫描；`removeRoot` 不取消在途扫描且不清理旧索引
### 6. `[中]` `projectContext.ts:27,32,65-66,81-87` & `projectContextStore.ts:81-94` — macOS/Linux 上 `skills/../memory` 在 `skills` 不存在时静默失效；切工作区旧 `save` 报错覆盖新状态；全局新建缺授权根
### 7. `[中]` `wikiLinks.ts:41-51,117,154-168` — `openWikiBacklink` 跳过路径归一化致 Windows 重复开同文件双标签；`normalizePath` 处理 `..` 弹出 `/` 与盘符前缀
### 8. `[中]` `editorFocus.ts:21-32` — `pointerdown` 捕获立即清空 `focusedSecondaryEditor`，Windows 下点窗口内菜单栏保存/撤销/重做错作用于主分栏
### 9. `[中]` `reviewStore.ts:58-64,103-108` — `ReviewPanel` 卸载后切文档不更新 `documentKey`，旧批注错挂到新文档；未命名文档首次保存后批注丢失
### 10. `[中]` `localHistoryRecorder.ts:30-49` & `localHistory.ts:22-25` — 订阅无防抖堆积全量 `tabs` 引用；失败静默吞错却写入 `seen` 永不重试；无 `fileVersion` 时签名退化为长度；UNC 路径被压坏
### 11. `[低]` `migrationScan.ts:8-35` — 单目录失败中断整库扫描；无前缀校验 `slice` 截坏相对路径；内层循环突破 5000 上限
### 12. `[低]` `useModalFocus.ts:23-51` & `workspaceLayoutStore.ts:25,38` — 嵌套弹窗 `Escape` 先关底层弹窗且未过滤不可见元素；分栏比例未防 `NaN`
