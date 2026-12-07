# Zeditor 测试计划（Test Plan）

> 阶段 11 文档收尾。基线（阶段 5 建立，阶段 10 复核）：前端 **1152** 测试、Rust **297** 测试、lint/build/clippy/fmt 全绿。

## 1. 测试栈

| 层 | 工具 | 命令 | 说明 |
| --- | --- | --- | --- |
| 前端单元 | `node --test tests/*.test.ts` | `npm test` | Node ≥ 22.12 type-stripping 直跑 `.ts`，无 vitest/jest |
| 前端类型 | `tsc -b` | `npm run build` 前置 | 严格类型检查 |
| 前端 Lint | `eslint .` | `npm run lint` | flat config |
| 前端构建 | `vite build` | `npm run build` | = `tsc -b && vite build` |
| Rust 单元 | `cargo test` | `cargo test` | bin crate（无 lib target，不可 `--lib`） |
| Rust Lint | `cargo clippy --all-targets -- -D warnings` | — | 警告即错误 |
| Rust 格式 | `cargo fmt --check` | — | 先 `cargo fmt` 应用再 `--check` |

**验证门禁**（roadmap:209）：每阶段 `npm test` + `cargo test` + `lint` + `build` + verify 脚本，不通过不进下一阶段。

## 2. 测试分布（tests/，166+ 文件）

| 领域 | 代表文件 | 覆盖 |
| --- | --- | --- |
| 主题引擎 | `theme_loader.test.ts`、`theme_tokens.test.ts` | loader/schema 解析、18 主题注册、token 派生、对比度 AA、文件↔注册表一致 |
| 表格公式 | `tableFormula.test.ts` | tokenizer/依赖图/求值/循环检测/增量重算/数据不破坏 |
| 表格操作 | `tableOps.test.ts` | sort/move/fill/TSV/HTML 导出序列化 |
| 知识管理 | `wiki*.test.ts`、`metadata*.test.ts`、`databaseQuery.test.ts`、`graphLayout.test.ts` | WikiLink 解析/引用改写/反链、Database 查询、图谱布局 |
| WYSIWYG | `wysiwyg*.test.ts`（19 文件） | 块序列化/offsetMap/domCaret/IME/渐进渲染纯逻辑层 |
| 导出 | `docxExport.test.ts`、`export*.test.ts` | DOCX 结构/图片对齐图注、导出模板、XSS 转义 |
| 安全 | `securityHardening.test.ts`、`security-*.test.ts` | 路径越界/凭证脱敏/签名/CSP |
| 图片资源 | `imageSyntax.test.ts`、`image_asset`（Rust） | 图片语法解析/引用移除、资源列目录/删除/越界防护 |
| 平台 | `platform*.test.ts`（9 文件） | macosAdaptation/clipboard/workflow、windows 文件关联/签名、原生菜单、窗口守卫 |
| Markdown | `markdown*.test.ts`（21 文件） | 解析/outline/lint/折叠/格式化 |

## 3. 守护式测试（结构约束）

- `tests/knowledgePanelWiring.test.ts`：知识 UI 组件 ≤200 行（`source(name)` 读 `src/components/Knowledge/{name}.tsx`）+ 模式断言（`GraphView` 须含 `<svg`/`knowledgeIndexService.graph`/`<circle`/`onFocus`/`tabIndex={0}` 等；`DatabaseView` 须含 `/knowledgeIndexService\.all`/`<table`/`onOpenDocument` 等）+ `AppIcon` token + `knowledge.css` 无硬编码色（`/#[0-9a-f]{3,8}\b|rgba?\(/i`）。
- `scripts/verify-*.mjs`（24 个）：桌面可靠性/IME/大文档/回收站/保存速度/编辑器 UI/历史/导出一致性/面板布局等结构验证（不在 CI 门禁，按需运行）。

## 4. 基准与验证脚本（scripts/）

- `benchmark-table-formula.mjs`：表格公式引擎基准（parseFormula/evaluateFormulaInTable/buildDependencyGraph/detectCycles/recalculateGrid/recalculateTable/recalculateAfterChange）。
- `benchmark-theme-tokens.mjs`：主题 token 派生基准（derivationHotpath/buildAllVariableMaps/mergeAllOverrides/singleThemeSwitch）。
- `verify-theme-engine.mjs`：主题引擎端到端集成门（17 项）。
- 浏览器基准（需运行中应用 + `ZEDITOR_TEST_URL`）：`benchmark-document-render.mjs`、`benchmark-document-open.mjs`、`benchmark-document-state.mjs`、`benchmark-wysiwyg.mjs`。

## 5. 回归清单（每阶段执行）

```bash
npm test                 # 前端单元（基线 1152）
npm run lint             # eslint
npm run build            # tsc -b && vite build
cargo test               # Rust 单元（基线 297）
cargo fmt --check        # Rust 格式（先 cargo fmt 应用）
cargo clippy --all-targets -- -D warnings   # Rust lint
node scripts/verify-theme-engine.mjs        # 主题引擎集成门（17 项）
```

## 6. 手工验收（无法自动化项）

- **运行时真机冒烟**：主题切换/图谱交互/重命名确认弹窗/查询条/属性卡编辑/scrollspy/打字机/阅读进度——**NOT RUN**（无 headless 环境，需运行应用手工演练）。
- **三平台 Word/WPS 导出实测**——**NOT RUN**（需真机）。
- **macOS/Linux 平台行为**——**NOT RUN**（本机 Windows）。

## 7. CI（.github/workflows/build.yml）

`quality-checks`（windows-latest：npm ci → 前端质量 → npm audit → cargo fmt/clippy/test）→ `prepare-release`（强制 `docs/releases/<tag>.md`）→ `build-macos`（aarch64+x86_64）→ `build-linux`（ubuntu-22.04）→ `build-windows`。`converter.yml` 独立发布签名 manifest。**缺口**：无 `pull_request` 触发（S8）；`npm audit` 网络故障静默放行；`verify-*`/`benchmark` 不在 CI。

## 8. 已知缺口

- 前端无组件级 DOM/IPC 测试（jsdom 系），WYSIWYG 仅纯逻辑层覆盖。
- 渲染管线浏览器基准未离线重跑（需运行应用）。
- `npm audit` 网络故障时静默放行（既有 CI 行为）。