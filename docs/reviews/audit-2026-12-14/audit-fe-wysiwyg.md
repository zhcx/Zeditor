# `Wysiwyg/` & `Preview/` 全量只读审计报告

## 审计范围
全量通读 13 个文件：`Wysiwyg/` (11 文件)、`Preview/` (2 文件)。

## 发现清单（共 12 条）

### 1. `[高]` `WysiwygEditor.tsx:798-827,1049-1050` & `WysiwygController.ts:174-179` & `wysiwygSession.ts:388-413,530-540` — 无条件 `selectionchange`/`scroll` 监听每次按键和 IME 期间触发 `getSelection()->flushWriteBack()` 击穿防抖并破坏输入法组合；`compositionend` 失靶致 `composing` 永卡 `true`
### 2. `[高]` `wysiwygSession.ts:649-699,1662-1668` & `WysiwygEditor.tsx:905-908` — `caretOffsetInBlock`/`handleBackspace` 未检查 `range.collapsed`，块内以块首为起点的非折叠选区按 Backspace 吞键/误剥前缀/误合并前段
### 3. `[高]` `wysiwygSession.ts:1032-1045,585-591` & `WysiwygEditor.tsx:195-201,359,376,381` — 围栏代码块编辑或切换语言后因只读 `<section>` 永不 `blur` 导致 `skipRenderIndex` 永不清空，永久显示旧代码/旧图表
### 4. `[高]` `WysiwygEditor.tsx:1070-1086,1421-1454` & `inlineEditing.ts:17-37` — 图片属性 `attributes as ImageSpec` 错配静默抹除宽高、脚注弹窗丢弃 `fields.content`、移除链接误删正文、点击未先 flush
### 5. `[高]` `WysiwygEditor.tsx:360-369,523-546,1332` & `BlockSourceEditor.tsx:21,33-35` & `wysiwygSession.ts:1048-1057` — 块源码编辑器按 `${index}:${kind}` 复用致串块、保存绕过冲突检测覆盖外部更新、`syncExternalSource` 反向覆盖竞态
### 6. `[高]` `WysiwygEditor.tsx:380,1117-1120` & `blockSerialize.ts:234` — 单击聚焦表格单元格即触发 `onInput` 脏化未修改文档并静默将单元格 `<br>` 销毁为空格
### 7. `[高]` `WysiwygEditor.tsx:988-1048` — 跨块选区删除/输入破坏行内语法平衡，`beforeinput` 放行 `input.data === null` 非字符删除可撕裂 React 块外壳（待验证）
### 8. `[中]` `WysiwygEditor.tsx:52,57-59,443-455,1098-1105` & `Preview.tsx:101,202-220`（关联 `safeHtml.ts`）— `openUrl` 缺协议白名单且 WYSIWYG 直读源码绕过 DOMPurify；`FORBID_TAGS` 未禁 `<style>` 允许 CSS 注入；`createContextualFragment` 三次解析纵深风险（待验证）
### 9. `[中]` `WysiwygEditor.tsx:471,1344` & `Preview.tsx:82` — WYSIWYG 未监听 `zeditor-theme-change` 读旧主题；Preview 正则漏检 `~~~mermaid` 与带空格围栏
### 10. `[中]` `WysiwygChrome.tsx:125-140,160-169,240,247-249` — AI 提示框缺 Esc/键盘提交、`Ctrl+F/H` 抢占源码输入框并意外 flush、高频重绑 5 个监听、`runAI` 异步写回竞态
### 11. `[中]` `WysiwygController.ts:50-75,105-130,211-228` — `onReviewKeyDown` O(N²) 重复派发、`.wysiwyg-review-layer` DOM 泄漏、`getTopForLineNumber` 恒返局部坐标、早期订阅失效
### 12. `[低]` `BlockSourceEditor.tsx:66` & `WysiwygCodeBlock.tsx:25,46,59` & `Preview.tsx:241-274` & `wysiwygSession.ts:1377,1732` — 源码/代码编辑层未判 IME Escape、`copied` 不复位、重复图片索引错位、CRLF 偏移漂移
