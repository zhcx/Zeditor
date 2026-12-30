import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getThemeById, resolveEffectiveVars } from '../src/themes/index.ts';
import { contrastRatio, parseHex } from '../src/themes/colorTokens.ts';
import {
  DESIGNER_THEME_PRESETS,
  detectActiveDesignerPreset,
  presetsForThemeMode,
} from '../src/utils/designerThemes.ts';
import { resolveAssociatedFileGroup } from '../src/utils/associatedFileIcon.ts';

test('All 6 designer theme presets pass WCAG AA contrast (>= 4.5) for body and accent text', () => {
  assert.equal(DESIGNER_THEME_PRESETS.length, 6);
  assert.equal(presetsForThemeMode('dark').length, 3);
  assert.equal(presetsForThemeMode('light').length, 3);

  for (const preset of DESIGNER_THEME_PRESETS) {
    const baseTheme = getThemeById(preset.mode)!;
    const effective = resolveEffectiveVars(baseTheme, preset.overrides);
    const bg = parseHex(effective['bg-document'])!;
    const fg = parseHex(effective['text-color'])!;
    const accentText = parseHex(effective['accent-text'])!;
    assert.ok(bg && fg && accentText, `Preset ${preset.id} missing valid hex tokens`);

    const bodyRatio = contrastRatio(fg, bg);
    const accentRatio = contrastRatio(accentText, bg);
    assert.ok(bodyRatio >= 4.5, `${preset.id} body contrast ${bodyRatio.toFixed(2)} < 4.5`);
    assert.ok(accentRatio >= 4.5, `${preset.id} accent contrast ${accentRatio.toFixed(2)} < 4.5`);

    assert.equal(detectActiveDesignerPreset(preset.mode, preset.overrides), preset.id);
  }
  assert.equal(detectActiveDesignerPreset('dark', undefined), null);
});

test('Atelier flagship UI layer and designer presets are wired cleanly', () => {
  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  const appTsx = read('src/App.tsx');
  assert.match(appTsx, /import '\.\/styles\/atelier-ui\.css';/);

  const settingsTsx = read('src/components/Settings/SettingsPanel.tsx');
  assert.match(settingsTsx, /presetsForThemeMode/);
  assert.match(settingsTsx, /designer-preset-grid/);

  const atelierCss = read('src/styles/atelier-ui.css');
  assert.match(atelierCss, /\.app \.document-pane-tabs \.tab\.active/);
  assert.match(atelierCss, /\.app \.cm6-live-header/);
  assert.match(atelierCss, /backdrop-filter:\s*blur/);

  // 外观说明与配色方案不得出现第三方竞品 App 名称
  const thirdPartyApps = /\b(?:Linear|Craft|Bear|Typora|Obsidian|Notion|Raycast|Arc|Zed)\b/i;
  const designerThemesTs = read('src/utils/designerThemes.ts');
  assert.doesNotMatch(designerThemesTs, thirdPartyApps);
  assert.doesNotMatch(atelierCss, thirdPartyApps);
  assert.doesNotMatch(settingsTsx, /参考\s*Linear|参考\s*Craft|参考\s*Bear|参考\s*Zed/i);
  const cssSnippetsTsx = read('src/components/Settings/CssSnippetsPanel.tsx');
  assert.doesNotMatch(cssSnippetsTsx, /导入 \.css \/ Typora|导入 Typora|已自动适配 Typora/);
});

test('Associated file icons map all 5 file types and open-editor-row aligns cleanly without inline paddingLeft', () => {
  assert.equal(resolveAssociatedFileGroup('README.md'), 'Zeditor.Markdown');
  assert.equal(resolveAssociatedFileGroup('未命名', { defaultMarkdownWhenNoExt: true }), 'Zeditor.Markdown');
  assert.equal(resolveAssociatedFileGroup('notes.txt'), 'Zeditor.Text');
  assert.equal(resolveAssociatedFileGroup('app.tsx'), 'Zeditor.Code');
  assert.equal(resolveAssociatedFileGroup('deploy.ps1'), 'Zeditor.Script');
  assert.equal(resolveAssociatedFileGroup('board.canvas'), 'Zeditor.Canvas');
  assert.equal(resolveAssociatedFileGroup('photo.png'), null);

  const root = process.cwd();
  const sidebarTsx = fs.readFileSync(path.join(root, 'src/components/Sidebar/Sidebar.tsx'), 'utf8');
  assert.doesNotMatch(sidebarTsx, /open-editor-row[\s\S]{0,120}paddingLeft:\s*12/);
  assert.match(sidebarTsx, /defaultMarkdown=\{!tab\.path && !tab\.title\.includes\('\.'\)\}/);
});
