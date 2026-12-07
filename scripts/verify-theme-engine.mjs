// 主题引擎集成门（纯 Node，无 DOM）：校验主题文件包 → loader 解析 → 注册表 → 导出 CSS →
// markdown token → 正文对比度 → 配色预设 的端到端一致性。
// 补充（不替代）单元测试（themeLoader/themeTokens/themeDesignTokens/exportTheme），
// 可挂入 pre-commit/CI 门。输出 pass/fail JSON 报告；任一检查失败时以退出码 1 结束。
// 用法：node scripts/verify-theme-engine.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseThemeFiles } from '../src/themes/loader.ts';
import { THEMES, getThemeById } from '../src/themes/index.ts';
import { buildThemeExportCss } from '../src/components/Export/exportTemplates.ts';
import { contrastRatio, parseHex } from '../src/themes/colorTokens.ts';
import { BLUE_TOPAZ_PRESETS, blueTopazPresetThemeOverrides } from '../src/themes/blueTopazPresets.ts';

/** 收集检查：单项失败不中断其余，最终汇总成报告。 */
const checks = [];
const check = (name, fn) => {
  try {
    fn();
    checks.push({ name, ok: true });
  } catch (error) {
    checks.push({ name, ok: false, error: error && error.message ? error.message : String(error) });
  }
};

/** 颜色归一：hex 大小写不敏感 + rgba 去空格 + 小数归一（.12 == 0.12），与 themeTokens.test.ts 一致。 */
const normColor = (value) => String(value).trim().toLowerCase().replace(/\s+/g, '')
  .replace(/(\d*\.\d+)/g, (matched) => String(parseFloat(matched)));

const THEME_DIRS = ['ocean-blue', 'midnight', 'paper', 'blue-topaz'];

const readThemeFiles = (dir) => {
  const base = `themes/builtin/${dir}`;
  return {
    manifest: readFileSync(`${base}/manifest.json`, 'utf8'),
    lightCss: existsSync(`${base}/light.css`) ? readFileSync(`${base}/light.css`, 'utf8') : undefined,
    darkCss: existsSync(`${base}/dark.css`) ? readFileSync(`${base}/dark.css`, 'utf8') : undefined,
    exportCss: existsSync(`${base}/export.css`) ? readFileSync(`${base}/export.css`, 'utf8') : undefined,
  };
};

// 1. 四个主题文件包能被 loader 解析校验（manifest 格式 / CSS 安全 / 体积 / 模式对应）。
const bundles = {};
for (const dir of THEME_DIRS) {
  check(`主题文件包解析：${dir}`, () => {
    bundles[dir] = parseThemeFiles(readThemeFiles(dir));
  });
}

// 2. 注册表完整性：仅保留 6 套旗舰主题（阶段 1 起删除其余旧主题）。
check('注册表含 6 套旗舰主题', () => {
  for (const id of ['ocean-blue', 'midnight', 'paper', 'paper-dark', 'blue-topaz', 'blue-topaz-dark']) {
    assert.ok(getThemeById(id), `注册表缺少主题：${id}`);
  }
  assert.equal(THEMES.length, 6, `注册表应有 6 个主题，实际 ${THEMES.length}`);
});

// 3. 文件 ↔ 注册表关键 token 一致（抽查 accent-color/text-color/bg-document，防文件与注册表漂移）。
const KEY_TOKENS = ['accent-color', 'text-color', 'bg-document'];
const registryIdFor = (bundle, mode) => {
  const manifest = bundle.manifest;
  if (manifest.modes.length === 1) return manifest.id;
  return mode === 'dark' ? `${manifest.id}-dark` : manifest.id;
};
for (const dir of THEME_DIRS) {
  for (const mode of ['light', 'dark']) {
    check(`文件↔注册表一致：${dir}/${mode}`, () => {
      const bundle = bundles[dir];
      if (!bundle) return; // 上一步解析失败，跳过
      const fileVars = bundle.varsByMode[mode];
      if (!fileVars) return; // 该模式无文件，跳过
      const regId = registryIdFor(bundle, mode);
      const reg = getThemeById(regId);
      assert.ok(reg, `注册表缺少：${regId}`);
      for (const key of KEY_TOKENS) {
        if (!(key in fileVars)) continue; // 文件未声明该 token，跳过
        assert.ok(key in reg.vars, `${dir}/${mode}：注册表缺少 --${key}`);
        assert.equal(normColor(reg.vars[key]), normColor(fileVars[key]), `${dir}/${mode}：--${key} 值不一致`);
      }
    });
  }
}

// 4. 导出 CSS 生成：已知主题产出合法 .export-document CSS，未知主题返回 null，且无危险内容。
check('导出 CSS 生成', () => {
  for (const id of ['ocean-blue', 'midnight', 'paper', 'blue-topaz']) {
    const css = buildThemeExportCss(id);
    assert.ok(css && css.includes('.export-document'), `导出 CSS 缺失或非法：${id}`);
    assert.ok(!/@import|javascript:|<script|url\(/i.test(css), `导出 CSS 含危险内容：${id}`);
  }
  assert.equal(buildThemeExportCss('nonexistent-theme'), null, '未知主题应返回 null');
});

// 5. Markdown 标题梯度：Blue Topaz 明暗各有 6 个互异 md-h1..h6（其余主题默认同色，不在此检查）。
check('Blue Topaz 标题梯度', () => {
  for (const id of ['blue-topaz', 'blue-topaz-dark']) {
    const theme = getThemeById(id);
    const heads = ['md-h1', 'md-h2', 'md-h3', 'md-h4', 'md-h5', 'md-h6'].map((key) => theme.vars[key]);
    assert.ok(heads.every(Boolean), `${id} 缺少 md-h1..h6`);
    assert.equal(new Set(heads).size, 6, `${id} 标题梯度应为 6 个互异色`);
  }
});

// 6. 正文对比度 AA：凡 6 位 hex 的 text-color/bg-document，对比度 ≥ 4.5:1。
check('正文对比度 AA', () => {
  let checked = 0;
  for (const theme of THEMES) {
    const textVar = theme.vars['text-color'];
    const bgVar = theme.vars['bg-document'];
    if (!textVar || !bgVar) continue;
    const text = parseHex(textVar);
    const bg = parseHex(bgVar);
    if (!text || !bg) continue; // 非 6 位 hex，跳过（无法计算）
    const ratio = contrastRatio(text, bg);
    assert.ok(ratio >= 4.5, `${theme.id} 正文对比度 ${ratio.toFixed(2)}:1 < 4.5:1`);
    checked += 1;
  }
  assert.ok(checked >= 6, `参与对比度检查的主题过少（${checked}），可能颜色格式异常`);
});

// 7. Blue Topaz 六套预设：每套都能展开为明暗两模式覆盖集。
check('Blue Topaz 六套预设', () => {
  assert.equal(BLUE_TOPAZ_PRESETS.length, 6, `应有 6 套预设，实际 ${BLUE_TOPAZ_PRESETS.length}`);
  for (const preset of BLUE_TOPAZ_PRESETS) {
    const overrides = blueTopazPresetThemeOverrides(preset.id);
    assert.ok(overrides, `预设覆盖缺失：${preset.id}`);
    assert.ok(overrides['blue-topaz'] && overrides['blue-topaz-dark'], `预设应展开为明暗两模式：${preset.id}`);
  }
});

// 汇总并输出报告。
const passed = checks.filter((item) => item.ok).length;
const failed = checks.filter((item) => !item.ok);
const report = {
  node: process.version,
  platform: process.platform,
  total: checks.length,
  passed,
  failed: failed.length,
  failures: failed,
  verdict: failed.length === 0 ? 'PASS' : 'FAIL',
};
console.log(JSON.stringify(report, null, 2));
if (failed.length > 0) process.exit(1);
