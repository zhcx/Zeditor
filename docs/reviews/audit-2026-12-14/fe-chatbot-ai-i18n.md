# Frontend Chatbot, AI, AIPalette, i18n & Types Audit

> Audited by subagent `cbf53c5a-ea31-440a-adb7-7e527e4efe25` (14 files, 3,998 lines, 100% coverage)

## 发现清单（共 12 条）

1. `[高]` `src/i18n/index.ts:1105-1116` `translateUiText` 未做 `Object.hasOwn` 防护，查询 `toString`/`constructor`/`valueOf` 等原型键时把文本篡改为 `"undefined"` 或原生函数源码。
2. `[高]` `src/i18n/UiLanguageBridge.tsx:16-47` 全树无差别遍历 `#root`，改写编辑器（Monaco/WYSIWYG `contenteditable`）、`.markdown-preview`、`.chatbot-messages`、`pre`/`code`/`textarea` 等用户正文 DOM。
3. `[高]` `src/i18n/UiLanguageBridge.tsx:61-88` 微任务 `flush` 缺 `disposed` 取消标志，语言切换/卸载后旧 `MutationObserver` 重新 `observe()` 造成永久泄漏与旧语言覆写。
4. `[高]` `src/components/Chatbot/AgentPanel.tsx:97-106,245-247,490-512` `isImplicitBackend` 为真时无条件覆盖 `model` 与 `reasoningEffort`，下拉选择彻底失效。
5. `[高]` `src/components/Chatbot/AgentPanel.tsx:164-171,307-339` Agent 运行中未禁用后端/会话选择器，切换会话不取消在途回合导致旧事件劫持新会话。
6. `[高]` `src/components/Chatbot/AgentPanel.tsx:578-593` `AgentMarkdown` 流式节流误写成防抖（debounce），高频流式输出期间完全冻结。
7. `[中]` `src/components/AI/AITranslationPopup.tsx:12-26` 未锚定原选区与标签页、多行译文破出引用块、窄视口负坐标裁切。
8. `[中]` `AgentPanel.tsx:76-77` 与 `AIChatbotPanel.tsx:105-116` 仅挂载时读取一次 `zeditor.workspace-roots`，切换工作区后陈旧。
9. `[中]` `AIChatbotPanel.tsx:247-275` 联网搜索异步阶段缺少取消与会话隔离竞态。
10. `[中]` `AgentPanel.tsx` / `WorkspaceContextPanel.tsx` / `AIChatbotPanel.tsx` / `AIPalette.tsx` 多处异步操作缺 `try/catch` 与防重入锁。
11. `[中]` `src/i18n/index.ts:1105-1116` `ja`/`ko` 回退链遗漏 `entries[value].en`（114 条）。
12. `[低]` `src/types/agent.ts` `Option<T>` 缺 `| null` 与 Rust `AgentSettings::default()` 缺 `pi`/`dsh`；`WorkspaceContextPanel` 随输入重置勾选；聊天链接缺外链拦截。
