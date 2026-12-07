# Zeditor 升级实施路线图（P0/P1）

> 配套文档：`docs/architecture/REFERENCE_COMPARISON_AUDIT.md`（审计全文）。本文档给出主题系统详细设计、分期实施计划、工程量估算、风险与回滚方案。
> 状态：**待用户确认**。确认前不进行任何代码改造。
> 范围：仅 P0+P1；P2 仅登记暂缓（见审计文档第九节）。

---

## 一、主题系统详细设计（P0 核心）

### 1.1 设计原则

1. **底座不动，外围补齐**：Zeditor 现有注入管道（`apply.ts` 行内注入 `<html>`、优先级高于样式表）、派生管道（`colorTokens.ts` 自动 AA 对比度、`monaco.ts` Monaco 主题派生）成熟度高于参考实现对应部分，全部保留；新建的是"主题作为用户资产"的外围（文件格式、加载器、设置、导出联动、校验）。
2. **稳定 ID 锚点**：主题 id 以 `manifest.id` 为准（文件夹名可改，id 不变——借鉴参考实现的 manifest.id 锚点思想）；12 套现有 legacy 主题 id 与 settings.json 存量值必须向后兼容，`apply.ts:34-35` 已有迁移先例可扩展为"未知 id→旗舰+记录日志"。
3. **单一 Token 体系**：不新造第二套 Token。现有三层（主题语义层 ~38 base → 别名层 main.css:8 → `--ui-*` 工作台契约层 81 个）保持；新增一层 **Markdown 层 token**（`--md-h1`…`--md-h6`、`--md-link`、`--md-blockquote` 等）支撑 Blue Topaz 标题梯度与引用样式，映射进 `.preview-document`（main.css:4574-4716 已全 token 化，只需扩展映射）。
4. **零 JS 执行面**：主题文件只含 CSS 变量与声明式设置 schema，与现有声明式插件白名单同一安全哲学（`pluginManifest.ts` 拒绝 code/script/entrypoint/url 键的先例直接复用）。
5. **CSP 兼容**：外置主题 CSS 只走行内变量注入（现有管道）或 `<style>` 标签，禁 inline script。

### 1.2 主题文件格式

```
themes/
├── builtin/
│   ├── ocean-blue/          # 默认商务蓝（旗舰浅色）
│   │   ├── manifest.json
│   │   ├── light.css
│   │   ├── dark.css
│   │   └── export.css
│   ├── midnight/            # 深色旗舰（与 ocean-blue 互为 partner）
│   ├── paper/               # 纸张暖色
│   └── blue-topaz/          # 蓝宝石（标题梯度+多套预设）
│       ├── manifest.json
│       ├── light.css
│       ├── dark.css
│       ├── export.css
│       └── presets/         # 六套配色预设（默认/极简/牛油果/蜂蜜牛奶/榛子巧克力/秋）
└── custom/                  # 用户导入主题（与 builtin 同格式）
```

**manifest.json 字段**：

```json
{
  "id": "ocean-blue",            // 必填，^[a-z0-9][a-z0-9._-]{0,80}$（复用 pluginManifest id 正则）
  "name": "Ocean Blue",
  "version": "1.0.0",
  "author": "zeditor",
  "description": "默认商务蓝，浅色旗舰",
  "modes": ["light", "dark"],     // 声明支持的模式；缺失模式静默回退该模式旗舰（参考实现机制）
  "partner": "midnight",          // 可选，明暗配对锚点
  "base": "vscode-light",         // 可选，从哪套 legacy 主题派生（用于"已修改/恢复默认"）
  "preview": "preview.png",       // 可选，512×288 预览图
  "compatibility": ">=0.8.0"
}
```

**light.css / dark.css**：只允许 `:root { --token: value; }` 变量声明（可选允许极少量排版选择器白名单，如 `.preview-document` 内的映射；解析器校验拒绝其他选择器/`@import`/`url()` 外链/`expression`/`javascript:`）。变量集 = 现有 ThemeDefinition.vars 全集（~38 base + syntax 11 + 新增 `--md-*`）。

**export.css**：导出文档专用 token 覆盖（可空）。

### 1.3 加载器（新增 `src/themes/loader.ts`）

- 扫描 builtin + custom 目录（经 Rust 主题目录扫描命令，复用 `app_config_file` 模式 commands.rs:596；浏览器双运行时降级为内置注册表）。
- 解析 manifest → 校验（id 正则/semver/modes/partner 存在性/体积上限 2MiB）→ 提取 `:root` 变量（简单块解析，无需完整 CSS parser）。
- 合并顺序：`base` 主题 vars → light/dark 覆盖 → `theme_overrides`（用户设置）→ `colorTokens` 派生 → `SYNTAX_TO_CODE_VAR` → `--md-*` 映射。
- 损坏回退：manifest 非法/变量缺失/解析失败 → 回退该模式旗舰主题 + 记录日志 + UI 提示（不静默）。
- 导入：解析 → 校验 → SHA-256 计算（Rust Ring 或 WebCrypto）→ 写入 `themes/custom/` → 注册 → 即时预览。
- **`public/theme-boot.js:9` validThemes 白名单必须与 loader 同步扩展**（否则非旗舰主题启动先落旗舰色，首帧色差）。

### 1.4 四套旗舰主题

| 主题 | 定位 | 关键色值（已确认与任务书一致） | 备注 |
|---|---|---|---|
| **Ocean Blue** | 默认商务蓝（浅色旗舰） | 主窗口 #F7F8FA / 编辑区 #FFFFFF / 品牌 #173E7A / 交互 #356AE6 / 正文 #202938 | = 现有 lightBase，实质是 vscode-light 的文件化+正式命名 |
| **Midnight** | 深色旗舰 | 主窗口 #171B22 / 侧栏 #1D232D / 编辑区 #202733 / 交互 #6EA8FE / 正文 #E6EBF2 | = 现有 darkBase；⚠ 与既有 midnight-dark(午夜,#151f2e) 不同色，新主题 id 用 `midnight`，legacy `midnight-dark` 保留不动避免混淆 |
| **Paper** | 纸张暖色 | 主窗口 #F4F0E6 / 编辑区 #FBF9F4 / 强调 #A53F2B / 正文 #302D29 | 新设；需补 dark 变体（暖暗色） |
| **Blue Topaz** | 蓝宝石 | 托帕蓝强调+标题梯度（h1-h6 各自颜色）+柔和引用+圆角代码/表格卡 | 自行实现（参考公开设计理念，不复制未许可文件）；需新增 `--md-h1..h6` token；六套配色预设放 presets/，设置面板可切换 |

每套主题必须完成**实际 UI + 编辑器 + 导出适配**（不得只给 CSS 不接入）：Monaco 经 `buildMonacoTheme` 自动派生（toMonacoColor 归一化保留）、预览经 `.preview-document` token 映射、导出经 export.css + "应用当前主题"开关。

### 1.5 主题设置面板（Style Settings 等价物）

- **声明式 schema**（JSON，非 JS）：设置项类型 = color / number / text / toggle / select / class；每项绑定一个 token 或一组 token（如"表格样式"→ --table-border-color/--table-header-bg/--table-stripe-bg）。
- **持久化**：`settings.json` 扩展 `theme_overrides: { [themeId]: { [tokenName]: value } }`（可选字段，旧版本读取不受影响——向后兼容）。
- **UI**：外观 tab 改造——主题选择卡（按 vars 画 bg/text/accent 三色点预览，替代纯文字 SettingsSelect）+ ⚙ 齿轮打开主题设置（分组/搜索/实时预览）+ 恢复主题默认 + 导入/导出主题文件。
- **即时预览**：设置变更 → 注入 overrides → 重走现有 applyThemeToDocument 管道（含 Monaco 同步）。

### 1.6 导出联动

- `applyExportTemplate`（exportTemplates.ts:43-54）增加"应用当前主题"开关（默认开，存量用户可选关）：注入当前主题 token 子集（--code-* / accent / text / border / --md-*）到导出 `<style>`；export.css 作为附加层。
- PDF 经 chrome.rs 壳页注入（已能注入 CSS，无需改动）；DOCX 映射 Word 原生样式（主题色→Word 样式色，经 docxExport.ts 的 shading/heading 参数）。
- 存量 localStorage 键 `zeditor.export-template` 不可破坏。

### 1.7 主题安全

- 禁止任意 JS 执行（schema 校验拒绝 code/script/entrypoint/module/url 键）。
- 限制外部资源加载（CSS 内禁 url() 外链；图片走 data: 内联，单资源 ≤12MB——借鉴参考实现上限）。
- 危险 URL 过滤（javascript:/data:text/html 等）。
- 防主题覆盖关键交互组件（白名单选择器机制）。
- 导入前格式/兼容性检查 + SHA-256 校验 + 可卸载恢复默认。

---

## 二、分期实施计划

### 阶段 0：安全修复包（P0-1，先行，~2-3 人日）

独立于功能改造，先堵住数据泄露面：S1（凭证 keychain/DPAPI）、S2（转换器签名 fail-closed）、S3（mcp_bridge.json 0600）、S4（assetProtocol scope 收紧）、N1（三个覆盖写命令补 ensure_fs_authorized）、N2（shell:allow-open 收紧）、N3（capabilities 去重+fs scope）。每项独立 commit，独立测试（tests/security-*.test.ts 已有 4 个文件可挂载）。

### 阶段 1：主题引擎基础（P0-2/P0-3/P0-5，~11-17 人日）

新增 loader/schema + 四套旗舰主题文件 + theme-boot 白名单扩展 + 导出跟随主题开关 + 主题预览卡 + 恢复默认。**第一阶段具体文件清单见审计文档第七节**。验收：四套主题在 UI/Monaco/预览/导出四端一致；legacy 12 套不回归；明暗切换无首帧色差；theme_loader.test/theme_tokens.test 通过。

### 阶段 2：主题设置面板 + Blue Topaz 完整化（P0-4，~6-8 人日）

声明式设置 schema + theme_overrides 持久化 + ⚙ 设置 UI + 导入导出+SHA-256 + Blue Topaz 标题梯度 token（--md-h1..h6）+ 六套配色预设。依赖阶段 1。

### 阶段 3：表格引擎（P0-6/P0-7，~10-16 人日）

- 公式引擎：`src/utils/tableFormula.ts` 独立纯函数解析器（tokenizer→依赖图→求值），禁 eval/Function；SUM/AVERAGE/MIN/MAX/COUNT+四则；循环引用检测（依赖图环检测）；无效引用检测；增量重算（只重算受影响单元格）；公式结果不破坏原始 Markdown（派生数据独立存储——方案：公式单元格存计算值，显示时按引用重算，或源码内保留公式注释，具体在实施时二选一并出对比说明）。
- 编辑补强：markdownTable.ts TableAction 枚举扩 sort/move/fill；TSV/Excel 粘贴铺开（现有 richTextCopy 链路）；宽表预览（横向滚动+列冻结）。
- 复制导出：Markdown/HTML/TSV/PNG（复用 export_image 链路）。

### 阶段 4：Markdown/WYSIWYG/阅读优化 + 导出缺陷修复（P0-8/P0-9/P0-10，~6-10 人日）

- 表格写回规范化收口（blockSerialize.ts:237-241 整表重排问题）。
- 长图裁切修复（ImageExportDialog 自适应高度/分段）。
- PDF 页码修复（chrome.rs 透传 footerTemplate + 移除失效 counter(page) + 关闭 URL 泄露）——需先核实 CDP PrintToPdf 参数透传路径。
- WYSIWYG window.alert 替换为应用弹窗体系；WYSIWYG 查找替换评估（能力不对称治理）。

### 阶段 5：基础性能与回归测试（P0-11，~3-5 人日）

主题切换/表格计算/渲染管线基准脚本（挂入 scripts/ 验证脚本文化）；新增 verify-theme-*.mjs；回归清单执行（167 前端测试+221 Rust 测试+lint+build）。

### 阶段 6：知识管理闭环（P1-1/P1-2/P1-3/P1-4，~19-31 人日）

- WikiLink 重命名/移动引用同步（先索引同步+打开标签路径修正，引用批量改写带确认弹窗+dry-run 报告）。
- 局部图谱（当前文档 1 跳+悬停高亮+缩放）先行；全局图谱交互增强；力导向评估 d3-force/sigma.js。
- Database 基础查询（TABLE/LIST/TASK/FROM/WHERE/SORT/LIMIT 白名单，复用 MetadataIndex.query）。
- Frontmatter 属性卡动态化+类型识别+筛选。

### 阶段 7：图片资源管理（P1-5/P1-6/P1-12，~11-18 人日）

拖拽导入（Editor+WysiwygEditor drop 处理）+资源面板（消费 linkCheck 四态）+缺失报告+批量路径修复+灯箱；WebP 转换/压缩（依赖决策：sharp 提为依赖 vs Rust image crate——需出对比）；ImageSource 接口层收敛（本地导入/媒体/图床/导出内嵌四套）。

### 阶段 8：写作体验（P1-7/P1-8，~5-8 人日）

专注写作模式扩展（workspaceMode）+打字机模式（Monaco revealOffset 参照 ImmersiveOutline.tsx:28-36）+阅读进度；大纲 scrollspy（复用 [data-source-line]+IntersectionObserver）+搜索+层级折叠。

### 阶段 9：专业导出（P1-9/P1-10，~11-17 人日）

PDF 书签/TOC 页码（两遍导出或 PDF outline 注入——**先评估再投入**，参考实现在 macOS/Linux 也无书签，行业先例可接受降级）；DOCX 增强（图片对齐/图注/Callout/块公式转图，不换库）。

### 阶段 10：跨平台与性能（P1-11，~6-10 人日）

文件树窗口化/虚拟化（Sidebar.tsx:832）；SSE O(n²) 修复（client.rs:1696-1698）；macOS 回收站功能补齐；知识索引持久化+批量扫描命令；三平台导出文件 Word/WPS 实测。

### 阶段 11：最终验收与文档收尾（~3-5 人日）

补齐 docs/design/{THEME_SYSTEM_DESIGN,DESIGN_TOKENS,EDITOR_UX_DESIGN,KNOWLEDGE_SYSTEM_DESIGN}.md、docs/testing/{TEST_PLAN,PERFORMANCE_BENCHMARK}.md、docs/implementation/{CHANGELOG,KNOWN_ISSUES}.md；验收标准 17 条逐项核对；最终报告。

---

## 三、工程量估算（人日，区间为估算置信范围）

| 阶段 | 内容 | 估算 | 置信度 |
|---|---|---|---|
| 0 | 安全修复包 | 2-3 | 高 |
| 1 | 主题引擎基础+四套主题+导出联动 | 11-17 | 中（Blue Topaz 复杂度浮动） |
| 2 | 主题设置面板+Blue Topaz 完整化 | 6-8 | 中 |
| 3 | 表格公式+编辑补强 | 10-16 | 中（公式派生数据存储方案有不确定性） |
| 4 | 渲染优化+导出缺陷修复 | 6-10 | 中（PDF 页码需先核实 CDP 路径） |
| 5 | 性能与回归测试 | 3-5 | 高 |
| 6 | 知识管理闭环 | 19-31 | 中（引用批量改写误伤风险需确认交互） |
| 7 | 图片资源管理 | 11-18 | 中（WebP 依赖决策待定） |
| 8 | 写作体验 | 5-8 | 高 |
| 9 | 专业导出 | 11-17 | 低-中（PDF 书签可行性待评估） |
| 10 | 跨平台与性能 | 6-10 | 中 |
| 11 | 最终验收与文档 | 3-5 | 高 |
| **合计** | | **~86-148 人日** | |

> 说明：① 区间下界对应"评估顺利、无返工"，上界对应含不确定性治理；② 阶段 9 的 PDF 书签建议先做 1 人日 spike 评估再决定是否投入；③ 表格公式的"派生数据存储"与 WebP 依赖两处不确定性建议在对应阶段开始前出微型对比说明（≤0.5 人日）锁定方案；④ 本估算为单人串行口径，多线并行可按阶段依赖压缩日历时间。

---

## 四、风险与回滚方案

### 4.1 高风险项与缓解

| 风险 | 等级 | 缓解措施 |
|---|---|---|
| 主题 ID 兼容性破坏存量用户配置 | 高 | legacy 12 套主题保留注册；未知 id 迁移到旗舰+日志；迁移路径写测试；settings.json 旧值不动 |
| Monaco rgba 陷阱（rgba 被判非法回退纯红） | 中 | toMonacoColor 归一化保留不动；新主题变量值规范为 #hex；加主题完整性测试 |
| 明暗双轨 CSS 死代码污染新主题 | 中 | 新引擎不引入 [data-theme] CSS 块，全部走行内变量注入；注入优先级测试 |
| 导出模板存量选择破坏 | 中 | zeditor.export-template 键不动；"应用当前主题"为新增开关默认开但可关 |
| 表格公式破坏原始 Markdown | 高 | 纯函数解析器（禁 eval）；公式结果与源码分离策略先出对比说明；sourcePreservation 测试扩展；fuzz 测试 |
| WikiLink 引用批量改写误伤 | 高 | 确认弹窗+dry-run 报告（先展示将改动的文件/位置清单）；逐文件原子写；改写前快照进本地历史 |
| PDF 书签/TOC 页码不可行 | 中 | 先 1 人日 spike；不可行则降级（页码修复仍做，书签记录为已知限制——有参考实现 macOS/Linux 先例） |
| CSP 拦截外置主题 CSS | 低 | 只走行内变量注入或 `<style>` 标签；theme-boot 首帧路径同步验证 |
| 双运行时（浏览器模式）功能缺失 | 中 | 每个新功能明确浏览器模式降级路径（loader 降级为内置注册表等） |

### 4.2 回滚策略

1. **Git 粒度**：每个工作项独立 commit（阶段 0 每项安全修复独立 commit）；禁止跨工作项混合提交。
2. **模块自包含**：主题 loader/schema 为新增层（删除即回退到现有 apply.ts 行为）；表格公式为纯函数模块（独立可删）；查询语言独立于视图层。
3. **配置向后兼容**：settings.json 扩展字段全部可选（theme_overrides 缺省=无覆盖）；旧版本 Zeditor 读新配置文件不报错。
4. **主题文件回退**：custom/ 目录主题卸载=删除目录+回退默认；builtin/ 主题恢复默认=删除 overrides+重读文件。
5. **数据保护**：所有涉及文档写入的操作（引用改写、公式、属性编辑）走现有 CAS（save_file_content_checked）+本地历史（local_history）双保险；不直接覆写。
6. **验证门禁**：每阶段结束执行 npm test（167）+cargo test（221）+lint+build+新增 verify 脚本；不通过不进入下一阶段。

---

## 五、待用户确认事项

1. 是否按上述 12 阶段顺序执行（阶段 0 安全修复先行）？
2. 表格公式"派生数据存储"倾向：A=源码保留公式注释+显示计算值 / B=公式存 frontmatter 或伴生文件——阶段 3 前出对比说明锁定。
3. WebP 优化依赖倾向：A=sharp 提为运行时依赖 / B=Rust image crate——阶段 7 前出对比说明锁定。
4. PDF 书签是否接受"先 spike 评估、不可行则降级"策略？
5. 第一阶段（阶段 1）文件清单（审计文档第七节）是否认可？

确认后从阶段 0 开始执行。
