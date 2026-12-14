# 主题 alias / 同义 token 冗余评估（verify-theme #14）

日期：2026-12-14
范围：`src/styles/main.css` 的 `--bg-app` / `--bg-shell` / `--info-color` / `--text-color`
结论：**经评估，本轮不做删除；保留并补充说明。** 理由见下。

## 1. 现状

| token | 定义位置（main.css 浅色 / 深色） | 同义对象 | 全仓引用计数（含 CSS/TS） |
| --- | --- | --- | --- |
| `--bg-app` | 12 / 139 | 与 `--bg-shell` 同值域族（应用背景 vs 外壳背景） | 19 |
| `--bg-shell` | 13 / 140 | 同上 | 5 |
| `--info-color` | 32 / 159 | 与 `--accent-color`（27 / 154）同值 | 2 |
| `--text-color` | 37 / 164 | 由 `src/themes/index.ts:238` 派生自 `--text-primary` | 179 |

`--text-color` 的相关派生见 `src/themes/index.ts:238`：
`derived['text-color'] = base['text-primary'] ?? base['text-color'];`
`--info-color` / `--bg-app` / `--bg-shell` 是 `src/themes/index.ts` 注册表里的独立基础键（浅色 108、109、128；深色 140、141、160），由 `scripts/generate-theme-data.mjs` 生成到 main.css 的 `THEME_TOKENS` 块，不是运行时的 `var()` 别名。

## 2. 评估

1. **`--info-color` 不是可删的重复定义**：它是语义色（info 状态），当前与 accent 恰好同色，但语义不同、可独立覆盖；删除会让「info 状态色」无名义入口。**保留**。
2. **`--bg-app` / `--bg-shell` 并非同义词**：浅色分别为 `#F6F7F9` / `#F2F4F7`，深色 `#0F172A` / `#131C2E`，用途是窗口底色 vs 外壳/侧栏底，两者都有引用（19 / 5）。**保留**。
3. **只有 `--text-color` 是真正的兼容别名**（由 `--text-primary` 派生），但全仓仍有 179 处引用（`main.css` 多数组件样式 + 少量 TS）。本轮只是清理过期色值，不应在无迁移工具的情况下批量替换 179 处；直接删除会让大量样式失去颜色。**保留，标记为后续可迁移的兼容别名**（后续批次可批量替换为 `--text-primary`，并保留 `var(--text-primary, var(--text-color))` 式兜底过渡）。
4. 本轮不改 `src/themes/index.ts` 的注册表结构（`derivedTokenKeys()` 仍包含 `text-color`；改它会牵动 themeTokens.test.ts 的「全部基础键覆盖」断言与生成脚本）。

## 3. 后续（不阻塞本轮）

- 若要真正收编：先 grep 全仓 `--text-color` 的 179 处引用，替换为 `--text-primary`，再把 `src/themes/index.ts:238` 的派生项列为 deprecated（或删除）；需单独批次 + 全量视觉回归。
- 本轮结论：**接受为已评估、延期处理（accepted, deferred）**，不改代码。
