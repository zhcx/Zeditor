# `aiStore.ts` & `appStore.ts` 全量只读审计报告

## 审计范围
100% 逐行通读：`src/stores/aiStore.ts` (1-1770)、`src/stores/appStore.ts` (1-1629)。

## 发现清单（共 12 条，含前次 4 项核验与修正）

### 1. `[高]` `aiStore.ts:1418-1419,1470-1548,1556-1565` — 流式聊天取消竞态（`listen` 期间取消变孤儿流）、`catch` 串扰新会话、`clearChatHistory` 漏取消与 `finally` 提前解绑监听（尾包时序「待验证」）
### 2. `[高]` `appStore.ts:975-990`（联动 `1272-1287`）— `openFile` 复用未命名标签漏判 `!activeTab.content` 且未清 `recoveryId`/`externalChangePending`，原地销毁「磁盘版本副本」等有内容未命名标签
### 3. `[高]` `appStore.ts:927,949,1300,1304,1326` — 路径比对未做 Windows 大小写/分隔符归一化，导致同文件重复开标签且 `saveTab` 跳过冲突校验直接覆写
### 4. `[高]` `aiStore.ts:1186,1243-1252,541,584` — `runGenie` 插入模式缺失标签/正文新鲜度校验且按旧长度钳位；`acceptPendingHunk`/`rejectPendingHunk` 漏传 `activeTabId`
### 5. `[高]` `aiStore.ts:663-666,685-720,810-837` — `runLinkCheck` 与静态校对分支缺 `try/catch`，异常后 `status` 永久锁死在 `'proofreading'`
### 6. `[中]` `aiStore.ts:1374-1379,1454-1467,1200,1217` — 二次调 `resolveProjectAIRequestSettings` 漏传 `selection` 静默抹掉用户所选模型/精灵模型；`requestArgs.max_tokens` 未用 camelCase `maxTokens` 致 Rust 忽略（待验证）
### 7. `[中]` `aiStore.ts:673-685,770-778,1690-1706` — `if (!aiReady && !aiRequested)` 条件写反致 `proofread_with_ai: false` 失效；校对结果缺过期校验且 `applyProofreadFix` 提前删项/未重算偏移
### 8. `[中]` `aiStore.ts:78-94,789-796,963-1148,1238-1241` — `invokeWithTimeout` 超时不取消后端（核验修正：目标是无取消通道的 `ai_request` 而非 `cancel_ai_chat`）、中文超时文案不命中重试、单次 AI 动作吞掉 `success: false` 甚至用原文误标脏文档
### 9. `[中]` `appStore.ts:748-755,976-990,1248-1263` — `reloadExternalFile`/`openFile`/`reopenTabWithEncoding` 在 `set` 前调 `resetValue` 触发假时间线快照；`reloadExternalFile` 清空撤销栈且删恢复快照失败仅 warn（前次项 2 核验）
### 10. `[中]` `appStore.ts:1182,1272-1289,753` — `dismissFileConflict`/`openExternalVersionCopy` 留下 `externalChangePending: true` 死锁（自动保存永久暂停、版本检查短路、无重开入口）；`reopenTabWithEncoding` 未清该标记且缺 `flushPendingEdits`（前次项 3 核验）
### 11. `[中]` `appStore.ts:52,1043-1065,1096-1122,1608-1614` — `convertDocument` 切标签前缺 `flushPendingEdits()`、并发覆盖 `converterDialogResolve` 永久挂起、取消安装弹窗被 `catch` 瞬间覆盖
### 12. `[低]` `appStore.ts:906-922,1440-1485,1506-1527` — `saveSettings` 静默吞错无回滚；`closeTab` 遗留悬空 `fileConflict`/`encodingDialog`；`updateTabContent` 同内容误标脏；`updateTabTitle` 确有缺陷但全仓无调用方（前次项 4 核验降级为低）
