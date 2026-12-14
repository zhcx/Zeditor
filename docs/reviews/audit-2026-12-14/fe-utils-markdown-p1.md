# Frontend Utils Markdown Part 1 Audit

> Audited by subagent `8206fd3b-adda-4469-b7f0-be740a5308ba` (8 files, 4,332 lines, 100% coverage)

## 发现清单（共 12 条）

1. `[高]` `src/utils/tableFormula.ts:70-98,127-135,334-338,443-455,503-506` 单元格坐标无上界致 `Infinity` 死循环、范围展开无上限 OOM、`Math.min(...values)`/`Math.max(...values)` 栈溢出。
2. `[高]` `src/utils/markdownPipeline.ts:316,349-353,371-373,386-390` `renderMath` 串行正则命中已生成的 `data-tex` 属性致属性逃逸/结构注入；`renderFormula` `catch` 分支未 HTML 转义。
3. `[高]` `src/utils/markdownPipeline.ts:387-388` & `src/utils/docxExport.ts:95-96` 块级公式正则 `\s*[\s\S]*?\s*` 存在 Θ(N³) 回溯 (ReDoS)，且不兼容 Windows CRLF。
4. `[高]` `src/utils/markdownLint.ts:177,201,236` `SPACED_EMPHASIS` 与 `TABLE_DELIMITER` 存在 Θ(N³) 回溯 (ReDoS)。
5. `[中]` `src/utils/exportDiagrams.ts:146-159` & `markdownEnhancers.tsx:510-553` Mermaid 全局单例主题竞态与导出失败后 `d${renderId}` 节点永久泄漏。
6. `[中]` `src/utils/docxExport.ts:49-57,301-310,360-366` 未剔除 XML 1.0 非法控制字符，空脚注与零宽图表可产出损坏 OOXML。
7. `[中]` `src/utils/markdownEnhancers.tsx:288-295,479-493` `isRemoteMediaSource` 放行 `asset:` 跳过路径校验。
8. `[中]` `src/utils/inlineTargets.ts:106-125,146,171,211-225,292-356` 光标移动重复全文扫描；含 `(` 的链接/图片偏移写坏源码；`[^name]:` 误判为引用。
9. `[中]` `src/utils/markdownTable.ts:195-205,225,299,305,412-416,470,653-654` 未跳过围栏代码块、大表 `Math.max(...spread)` 栈溢出、不齐行插列错位、`sortableNumber` 回溯。
10. `[低]` `src/utils/tableFormula.ts:148-152,579-581` 依赖图遗漏自环且溢出 `Infinity`/`NaN` 静默输出 `'0'`。
11. `[低]` `src/utils/markdownEnhancers.tsx:39,166-173,389,579-588` 拖动缺 `pointercancel`、无界列宽缓存、悬停重解析全文、`pre.isConnected` 缺失。
12. `[低]` `markdownPipeline.ts`/`docxExport.ts` 块公式缺 CRLF 兼容、DOCX `href` 漏 `restoreMath`、`exportDiagrams.ts` 滚动样式未落到挂载节点。
