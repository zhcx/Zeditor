# `App.tsx` / `MenuBar/` / `Sidebar/` 只读审计报告

## 审计范围
全量通读 8 个文件（4619 行）：`App.tsx`、`MenuBar.tsx`、`Sidebar.tsx`、`DocumentSearchPanel.tsx`、`BacklinksSection.tsx`、`LocalHistoryPanel.tsx`、`FileTypeIcon.tsx`、`document-search-panel.css`。

## 发现清单（共 12 条）

### 1. `[高]` `App.tsx:341-435` — 关闭/退出/更新安装守卫未先 `flushPendingEdits()`，macOS 关窗与退出握手丢请求及误删恢复快照
### 2. `[高]` `Sidebar.tsx:501-564,574-590,740-758` — 新建文件调 `create_file` 无条件覆写已有文件；重命名漏更 `currentFile` 与已开标签；剪切粘贴在 Windows 用 `/` 拼路径判重失效且吞错
### 3. `[高]` `LocalHistoryPanel.tsx:21-67` — 切换文档未清空预览且校验仅比 `latest.path !== currentFile`，可将 A 文档历史内容覆盖写入 B 文档
### 4. `[高]` `MenuBar.tsx:492,1013-1031` & `App.tsx:715-724,879-897` — 菜单栏切换主题/语言只调 `setSettings` 未 `save_settings` 落盘（重启失效）；`'system'` 勾选态不同步；macOS 窗口底色 IPC 竞态
### 5. `[高]` `MenuBar.tsx:109-124,301-317,390-393` — 自建 `MarkdownIt({ html: true })` 渲染远端 Release Notes 且漏拦更新弹窗 `<a>` 链接，点击可致整个 WebView 顶层跳转
### 6. `[中]` `App.tsx:637,702-711,749-762,905-946` & `MenuBar.tsx:547-587` — Tauri 监听卸载缺 `disposed` 守卫与 `.catch`；更新下载取消后 `downloadDone` 永久卡死
### 7. `[中]` `BacklinksSection.tsx:30-49,103-113` — `WorkspaceSync` 增量入库使 `knowledgeIndexService.get(documentPath)` 恒真，永久短路 Rust `find_wiki_backlinks`
### 8. `[中]` `Sidebar.tsx:182,193,217,641-662` & `DocumentSearchPanel.tsx:27,46,54,97-100,185` — 按键级全侧栏重渲染与 5 秒轮询级联重建；搜索无防抖正则 + 2000 条截断致全部替换静默漏替
### 9. `[中]` `Sidebar.tsx:665-673,875-883,994,1191-1198,1260-1271` — 右键「折叠文件夹」条件写反完全失效；一级子目录误判为 `root`；`onReset` 陈旧闭包清空工作区树
### 10. `[中]` `App.tsx:479-484,674-676` & `MenuBar.tsx:589-627` & `Sidebar.tsx:722-727,826-861` — 自动保存与多文件打开遇首个错误即中断后续项，多处静默吞错与未捕获 rejection
### 11. `[低]` `App.tsx:765-785,801-820,960-975,1476,1639-1653` — 沉浸退出与侧栏跳转硬编码 `'split'` 覆写 WYSIWYG 偏好；macOS 快捷键未避让原生菜单；AI 翻译选区未 flush
### 12. `[低]` `MenuBar.tsx:489,849-856,1070-1151` — 冗余订阅、无依赖 `useEffect` 反复重绑、macOS 原生菜单因依赖整个 `settings` 频繁重建且未释放旧句柄
