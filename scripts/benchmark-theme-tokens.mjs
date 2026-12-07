// 主题 token 计算基准（纯 Node，无浏览器）：测量两块成本——
//  1) 派生热路径：colorTokens 核心计算（defineTheme 加载期对 18 套主题调用的 accessibleSolidColor/
//     accessibleTextColor/readableForeground/contrastRatio）；
//  2) 主题切换计算成本（排除 DOM 写入）：逐主题构建 CSS 变量映射 + 合并 theme_overrides。
// 时间只报告、不设阈值，沿用 scripts/ 基准脚本约定。
// 用法：node scripts/benchmark-theme-tokens.mjs
//   可选环境变量：THEME_TOKEN_ITERATIONS / THEME_TOKEN_WARMUPS
import assert from 'node:assert/strict';
import { THEMES } from '../src/themes/index.ts';
import {
  parseHex,
  contrastRatio,
  accessibleSolidColor,
  accessibleTextColor,
  readableForeground,
} from '../src/themes/colorTokens.ts';

const ITERATIONS = Number(process.env.THEME_TOKEN_ITERATIONS || 20);
const WARMUPS = Number(process.env.THEME_TOKEN_WARMUPS || 3);
const HEX6 = /^#[0-9a-fA-F]{6}$/;

// 正确性锚点：注册表规模、派生函数产出合法值。
assert.equal(THEMES.length, 18, 'registry should contain 18 themes');
const probe = THEMES[0];
assert.ok(HEX6.test(accessibleSolidColor(probe.vars['accent-color'])), 'accessibleSolidColor → 6-hex');
assert.ok(contrastRatio(parseHex(probe.vars['text-color']), parseHex(probe.vars['bg-document'])) >= 4.5, 'AA contrast baseline');

// 代表性 theme_overrides 样本（叶子 token 覆盖，模拟设置面板写入）。
const sampleOverride = { 'accent-color': '#ff5733', 'md-h1': '#123456', 'code-bg': '#222222' };

const measure = (fn) => {
  const samples = [];
  for (let i = 0; i < WARMUPS + ITERATIONS; i += 1) {
    const start = performance.now();
    fn();
    if (i >= WARMUPS) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return Number(samples[Math.floor(samples.length / 2)].toFixed(3));
};

const report = {
  node: process.version,
  platform: process.platform,
  themes: THEMES.length,
  iterations: ITERATIONS,
  warmups: WARMUPS,
  timingScope: 'Node 纯计算计时，排除 DOM 写入（injectThemeVars 的 setProperty 成本不在此内）；样本中位数，不设阈值。',
  results: {},
};

// 1) 派生热路径：对全部 18 套主题跑一遍核心颜色派生（加载期 defineTheme 成本的可重复度量）。
report.results.derivationHotpathMedianMs = measure(() => {
  for (const theme of THEMES) {
    const accent = theme.vars['accent-color'];
    const surface = theme.vars['bg-document'];
    const solid = accessibleSolidColor(accent);
    accessibleTextColor(accent, surface, theme.mode);
    readableForeground(solid);
    contrastRatio(parseHex(theme.vars['text-color']), parseHex(surface));
  }
});

// 2) 变量映射构建：逐主题把 vars（键不带 --）展开为 --key→value 映射（injectThemeVars 前置准备）。
report.results.buildAllVariableMapsMedianMs = measure(() => {
  for (const theme of THEMES) {
    const map = new Map();
    for (const [key, value] of Object.entries(theme.vars)) map.set(`--${key}`, value);
    if (map.size < 30) throw new Error('variable map too small');
  }
});

// 3) 覆盖合并：逐主题把 theme_overrides 合并进 vars（applyThemeToDocument 的 merged 计算）。
report.results.mergeAllOverridesMedianMs = measure(() => {
  for (const theme of THEMES) {
    const merged = { ...theme.vars, ...sampleOverride };
    if (merged['accent-color'] !== '#ff5733') throw new Error('override not applied');
  }
});

// 4) 单主题切换：构建变量映射 + 合并覆盖（一次切换的代表性计算成本）。
report.results.singleThemeSwitchMedianMs = measure(() => {
  const theme = THEMES[0];
  const merged = { ...theme.vars, ...sampleOverride };
  const map = new Map();
  for (const [key, value] of Object.entries(merged)) map.set(`--${key}`, value);
  if (map.size < 30) throw new Error('single switch map too small');
});

console.log(JSON.stringify(report, null, 2));