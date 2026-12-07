import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseThemeFiles, extractRootVars, resolveUnknownTheme, type ThemeSourceFiles } from '../src/themes/loader.ts';
import {
  parseThemeManifest,
  assertThemeCssSafe,
  assertThemeByteSize,
  parseThemeSettingsSchema,
  MAX_THEME_FILE_BYTES,
} from '../src/themes/schema.ts';

const THEME_ROOT = 'themes/builtin';

/** 从文件系统读入一套主题目录，构造 loader 所需的原始文件包。 */
const readTheme = (dir: string): ThemeSourceFiles => {
  const base = `${THEME_ROOT}/${dir}`;
  const manifest = readFileSync(`${base}/manifest.json`, 'utf8');
  const lightCss = existsSync(`${base}/light.css`) ? readFileSync(`${base}/light.css`, 'utf8') : undefined;
  const darkCss = existsSync(`${base}/dark.css`) ? readFileSync(`${base}/dark.css`, 'utf8') : undefined;
  const exportCss = existsSync(`${base}/export.css`) ? readFileSync(`${base}/export.css`, 'utf8') : undefined;
  return { manifest, lightCss, darkCss, exportCss };
};

test('四套内置主题目录可被 loader 解析为合法文件包', () => {
  for (const dir of ['ocean-blue', 'midnight', 'paper', 'blue-topaz']) {
    const bundle = parseThemeFiles(readTheme(dir));
    assert.equal(bundle.manifest.id, dir, `${dir} manifest.id 应等于目录名`);
    assert.ok(bundle.manifest.modes.length >= 1, `${dir} 应至少声明一个模式`);
    for (const mode of bundle.manifest.modes) {
      const vars = bundle.varsByMode[mode];
      assert.ok(vars, `${dir} 声明了 ${mode} 模式但解析后缺少变量表`);
      assert.ok(Object.keys(vars).length > 0, `${dir} ${mode} 变量表为空`);
    }
  }
});

test('ocean-blue 仅浅色、midnight 仅深色、paper/blue-topaz 明暗双模式', () => {
  assert.deepEqual(parseThemeFiles(readTheme('ocean-blue')).manifest.modes, ['light']);
  assert.deepEqual(parseThemeFiles(readTheme('midnight')).manifest.modes, ['dark']);
  assert.deepEqual(parseThemeFiles(readTheme('paper')).manifest.modes, ['light', 'dark']);
  assert.deepEqual(parseThemeFiles(readTheme('blue-topaz')).manifest.modes, ['light', 'dark']);
});

test('extractRootVars 只取 :root 块内的 --key 并去掉前缀', () => {
  const vars = extractRootVars(':root { --bg-app: #f7f8fa; --accent-color: #356ae6; }\nbody { --ignored: red; }');
  assert.deepEqual(vars, { 'bg-app': '#f7f8fa', 'accent-color': '#356ae6' });
});

test('resolveUnknownTheme 按 -light 后缀回退旗舰，与 apply.ts 遗留迁移语义一致', () => {
  assert.deepEqual(resolveUnknownTheme('claude-light', 'ocean-blue', 'midnight'), { id: 'ocean-blue', mode: 'light' });
  assert.deepEqual(resolveUnknownTheme('some-removed-theme', 'ocean-blue', 'midnight'), { id: 'midnight', mode: 'dark' });
  assert.deepEqual(resolveUnknownTheme('foo-dark', 'ocean-blue', 'midnight'), { id: 'midnight', mode: 'dark' });
});

test('manifest 拒绝可执行键、非法 id/版本/modes 与路径穿越', () => {
  const base = { id: 'demo', name: 'Demo', version: '1.0.0', author: 'Zeditor', description: '演示', modes: ['light'] };
  assert.equal(parseThemeManifest(JSON.stringify(base)).id, 'demo');
  assert.throws(() => parseThemeManifest(JSON.stringify({ ...base, code: 'alert(1)' })), /不允许|代码/);
  assert.throws(() => parseThemeManifest(JSON.stringify({ ...base, script: 'x' })), /不允许|代码/);
  assert.throws(() => parseThemeManifest(JSON.stringify({ ...base, url: 'http://x' })), /不允许/);
  assert.throws(() => parseThemeManifest(JSON.stringify({ ...base, id: '../bad' })), /id/i);
  assert.throws(() => parseThemeManifest(JSON.stringify({ ...base, version: '1.0' })), /版本/);
  assert.throws(() => parseThemeManifest(JSON.stringify({ ...base, modes: [] })), /modes/);
  assert.throws(() => parseThemeManifest(JSON.stringify({ ...base, modes: ['sepia'] })), /modes/);
  assert.throws(() => parseThemeManifest(JSON.stringify({ ...base, light: '../../etc/passwd' })), /相对文件名/);
  assert.throws(() => parseThemeManifest(JSON.stringify({ ...base, dark: 'C:\\windows\\x.css' })), /相对文件名/);
  assert.throws(() => parseThemeManifest('not json'), /JSON/);
});

test('CSS 安全断言拒绝脚本与远程资源，放行 data: 内联图片/字体', () => {
  assert.doesNotThrow(() => assertThemeCssSafe(':root { --bg-app: #fff; }'));
  assert.throws(() => assertThemeCssSafe('@import url(x.css);'), /@import/);
  assert.throws(() => assertThemeCssSafe(':root { --x: expression(alert(1)); }'), /expression/);
  assert.throws(() => assertThemeCssSafe(':root { --x: javascript:void(0); }'), /javascript/);
  assert.throws(() => assertThemeCssSafe(':root { --x: vbscript:x; }'), /vbscript/);
  assert.throws(() => assertThemeCssSafe(':root { --bg: url(https://evil/x.png); }'), /外部资源|被拒绝/);
  assert.throws(() => assertThemeCssSafe(':root { --bg: url(./relative.png); }'), /外部资源|被拒绝/);
  assert.doesNotThrow(() => assertThemeCssSafe(':root { --bg: url(data:image/png;base64,AAA); }'));
  assert.doesNotThrow(() => assertThemeCssSafe(':root { --bg: url(data:font/woff2;base64,AAA); }'));
  assert.throws(() => assertThemeCssSafe(':root { --bg: url(data:application/octet-stream;base64,AAA); }'), /data:/);
});

test('assertThemeByteSize 拒绝超限与非法值', () => {
  assert.doesNotThrow(() => assertThemeByteSize(1024, 'x.css'));
  assert.throws(() => assertThemeByteSize(MAX_THEME_FILE_BYTES + 1, 'x.css'), /上限|超过/);
  assert.throws(() => assertThemeByteSize(-1, 'x.css'), /无效/);
  assert.throws(() => assertThemeByteSize(Number.NaN, 'x.css'), /无效/);
});

test('parseThemeSettingsSchema 校验控件白名单、变量名与唯一性', () => {
  const schema = parseThemeSettingsSchema(JSON.stringify({
    title: '演示',
    settings: [
      { id: 'bg-heading', control: 'heading', label: '背景' },
      { id: 'accent', control: 'color', label: '强调色', tokens: ['--accent-color'], default: '#356ae6' },
      { id: 'radius', control: 'slider', label: '圆角', tokens: ['--ui-radius'], min: 0, max: 12, step: 1 },
    ],
  }));
  assert.equal(schema.title, '演示');
  assert.equal(schema.settings.length, 3);
  assert.equal(schema.settings[1].tokens?.[0], '--accent-color');

  assert.throws(() => parseThemeSettingsSchema(JSON.stringify({
    settings: [{ id: 'a', control: 'color', label: 'A' }, { id: 'a', control: 'color', label: 'B' }],
  })), /重复|无效/);
  assert.throws(() => parseThemeSettingsSchema(JSON.stringify({
    settings: [{ id: 'a', control: 'execute', label: 'A' }],
  })), /control/);
  assert.throws(() => parseThemeSettingsSchema(JSON.stringify({
    settings: [{ id: 'a', control: 'color', label: 'A', tokens: ['accent-color'] }],
  })), /变量名|tokens/);
  assert.throws(() => parseThemeSettingsSchema(JSON.stringify({ settings: [] })), /空/);
  assert.throws(() => parseThemeSettingsSchema(JSON.stringify({
    settings: [{ id: 'a', control: 'slider', label: 'A', min: '0' }],
  })), /有限数值|min/);
});
