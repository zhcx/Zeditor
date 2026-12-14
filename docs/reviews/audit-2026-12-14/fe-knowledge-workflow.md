# Frontend Knowledge, Library, DocumentSwitcher & WorkflowViewer Audit

> Audited by subagent `64262ea5-7b11-4957-9b40-3927b693c2c1` (31 files, 100% coverage)

## 发现清单（共 12 条）

1. `[高]` `useKnowledgeActions.ts:37,59-61,81-82` 知识库重命名未更新 `state.currentFile`，且 Windows 路径斜杠用 `===` 比较导致活动标签匹配失败、保存写回旧路径、删除不关标签页。
2. `[高]` `TasksView.tsx:34-40` 任务勾选 Windows 路径 `===` 绕过未保存保护、后台标签漏同步、活动标签标为假脏且未更新 `fileVersion`。
3. `[高]` `DocumentSwitcher.tsx:435-459` 工作区批量替换直接写盘未同步已打开标签页，且截断态确认数量用 `matches.length` 严重低估实际替换范围。
4. `[高]` `PropertiesView.tsx:21-24,74-81` Frontmatter 编辑失焦静默篡改 boolean/number/object 为字符串，且按 `/[,，\s]+/` 撕裂含空格数组项。
5. `[高]` `WorkflowViewer.tsx:76,107-122` 跨工作流文档切换未重置 `patches` 补丁队列（`Preview.tsx:307` 也未传文档 `key`），前文档未提交补丁会误写入新文档。
6. `[高]` `DatabaseView.tsx:22,82` 数据库查询结果误传原始 `onOpenDocument` 而非包装后的 `openDocument`，默认挂载下所有查询结果点击失效。
7. `[中]` `WorkflowInspector.tsx:171-173,415,439` `removedWithKeys` 未按 `jobId`/`stepIndex` 隔离，跨步骤同名 `with` 键被误禁用且撤销失效。
8. `[中]` `WorkflowInspector.tsx:222-228` & `WorkflowViewer.tsx:86-91` 点击跨 Job 步骤诊断时闭包读旧 `selectedJobId`，目标步骤永不选中。
9. `[中]` `AssetManagerDialog.tsx:33-38,101-114,134-137` 图片删图漏检 Windows `.assets\`、`flushPendingEdits` 错序跳过引用清理、删图前未锁定原文档路径。
10. `[中]` `PinnedSection.tsx:38-40` 置顶文件夹点击仍调 `openFile(item.path)` 导致打开失败。
11. `[中]` `CalendarView.tsx:26-28` 「新建今日日记」使用 UTC `toISOString()`，UTC+8 凌晨 00:00-07:59 创建昨日日记。
12. `[低]` `useGraphViewport.ts` / `WorkflowCanvas.tsx` React 18 被动 `onWheel` `preventDefault()` 失效与 `releasePointerCapture`/`ctm.inverse()` 防护缺失。
