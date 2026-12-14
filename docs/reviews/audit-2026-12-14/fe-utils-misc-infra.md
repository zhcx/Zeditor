# Frontend Utils Misc Infra Audit

> Audited by subagent `b8390b49-eccb-415c-bc71-0b1b8d620dcf` (53 files, 2,607 lines, 100% coverage)

## 发现清单（共 12 条）

1. `[高]` `src/utils/mcpTools.ts:16-60` MCP 路径校验存在 Windows 驱动器相对路径（`C:workspace\file.md`）逃逸、首尾空白校验与调用不一致、POSIX 强制小写折叠、`web://` 死代码守卫。
2. `[高]` `src/utils/fileIcon.ts:91-103` 图标映射表直接索引纯对象原型链，工作区存在 `constructor` 或 `.constructor` 文件时侧边栏 React 树崩溃。
3. `[高]` `src/utils/frontmatter.ts:45` & `src/utils/knowledgeSearch.ts:3-8` YAML 别名炸弹在 `parseFrontmatter` 抛未捕获异常；循环锚点在 `knowledgeSearch` 引发无限递归栈溢出。
4. `[中]` `src/utils/documentSafety.ts:19-27` `isPathWithin` 存在 Windows 盘符根目录（`C:\`）误判、空根全匹配及缺少 `..` 归约。
5. `[中]` `src/utils/projectContext.ts:20-24,32-37` `normalizeWorkspaceRoot` 对 Windows 盘符根目录大小写不一致致工作区上下文失效。
6. `[中]` `src/utils/aiRequestSettings.ts` & `aiProviderProfiles.ts` AI 档案反序列化缺类型校验、服务商选择与遗留密钥/顶层字段不一致。
7. `[中]` `src/utils/migration.ts:42-47` `validateTyporaTheme` 外部资源正则可被 CSS 转义/注释/`image-set` 绕过且先于 2 MiB 体积上限执行。
8. `[中]` `src/utils/frontmatter.ts:12-14,63,71` `updateFrontmatter` 在带 BOM 文件上重复写入 `\uFEFF`；未闭合 `---` 时清空 `body`。
9. `[低]` `src/utils/platformShortcuts.ts` `toAccelerator` 丢弃 `Control` 与 `+` 按键、`formatShortcut` 误改自然语言短语。
10. `[低]` `src/utils/boundedCache.ts:25,45-60` 未拒绝 `NaN` 权重导致永久瘫痪淘汰机制。
11. `[低]` `src/utils/knowledgeTree.ts` & `workspaceTree.ts` Windows 大小写/分隔符严格相等比对致丢节点或跳过刷新。
12. `[低]` `src/utils/pluginManifest.ts` & `recentHistory.ts` 缺总量上限与有限数值校验。
