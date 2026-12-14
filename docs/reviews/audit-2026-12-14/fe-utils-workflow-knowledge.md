# Frontend Utils Workflow & Knowledge Audit

> Audited by subagent `2fa18775-103b-423a-a50c-8d792dd68069` (19 files, 3,891 lines, 100% coverage)

## 发现清单（共 12 条）

1. `[高]` `src/utils/metadataIndex.ts:125-140` 含路径斜杠的 Wiki 链接（`[[folder/note]]`/`[[../note]]`）因先剥 `.md` 再查 `.md` 键、顶层拼前导 `/`、不归约 `..` 导致解析必然失败；`suggestWikiTargets` Windows 反斜杠未规范化。
2. `[高]` `src/utils/linkPreview.ts:43-70` `resolveLocalHref` 放行 UNC/协议相对路径至后端 `link_preview`（Windows NTLM 凭据外泄风险）、`decodeURIComponent` 无 `try/catch` 抛 `URIError`、`file:///C:/` 与 `..\` 路径解析错误、`catch` 缺少 `pending` 竞态校验。
3. `[高]` `src/utils/workflowEdits.ts:92-97,212` `coerceWithValue` 对 `with:` 参数做数字强转，静默把 `"3.10"`/`"1.20"`/`"0123"`/大整数破坏为 `3.1`/`1.2`/`123`/失真浮点。
4. `[高]` `src/utils/aiGenies.ts:115-125` `extractGenieTarget` 仅按 `\n\n` 切分段落，在 Windows CRLF（`\r\n\r\n`）文档下静默膨胀为全文替换。
5. `[高]` `src/utils/reviewModel.ts:179-202` `decideReviewHunk` 改写 `before`/`after` 却未固化 `reviewBase`，导致二次决策时 hunk ID 与偏移错乱。
6. `[中]` `src/utils/reviewModel.ts:204-211` `reviewProposalDecorations` 用 `hunk.after.length` 计算当前文档的 `addition` 终点 `to`，导致高亮错位与越界。
7. `[中]` `src/utils/databaseQuery.ts:74-86,158-181,203-210` 查询词法切分未跳过引号、`buildQueryText` 未转义引号、`parseWhere` 边界缺陷。
8. `[中]` `codeLanguages.ts:138,145,166` / `databaseQuery.ts:127` / `metadataIndex.ts:212` 纯对象下标查找缺 `Object.hasOwn`，触发 `Object.prototype` 泄漏。
9. `[中]` `src/utils/linkCheck.ts:86-109,132-145,160-164` `outsideCodeSpans` 反引号数失配、`#`/`?` 先于标题剥离、含括号路径截断。
10. `[中]` `src/utils/workflowEdits.ts:117,193-196,237-242` `step.set` 绕过 `setValue` 丢注释、多行 `run` 比对失配、含语法错误文档未阻断回写。
11. `[低]` `src/utils/graphLayout.ts:57-68,107-139` `frontier` 为空未提前退出且缺有限参数防护。
12. `[低]` `src/utils/databaseQuery.ts:292-294` `FROM "folder"` 用子串 `.includes()` 导致跨目录误命中。
