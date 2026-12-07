import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLUE_TOPAZ_PRESETS,
  getBlueTopazPresetById,
  blueTopazPresetOverrides,
  blueTopazPresetThemeOverrides,
  PRESET_TOKEN_KEYS,
} from '../src/themes/blueTopazPresets.ts';

const HEX = /^#[0-9a-fA-F]{6}$/;

test('恰好六套预设且 id 唯一', () => {
  assert.equal(BLUE_TOPAZ_PRESETS.length, 6);
  const ids = BLUE_TOPAZ_PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, 6);
  assert.deepEqual(ids, ['topaz', 'simplicity', 'avocado', 'honey', 'hazelnut', 'autumn']);
});

test('每套预设含中英文名与说明', () => {
  for (const preset of BLUE_TOPAZ_PRESETS) {
    assert.ok(preset.label.length > 0, `${preset.id} 缺 label`);
    assert.ok(preset.labelEn.length > 0, `${preset.id} 缺 labelEn`);
    assert.ok(preset.description.length > 0, `${preset.id} 缺 description`);
  }
});

test('每套预设明暗两版均覆盖全部约定 token 键', () => {
  for (const preset of BLUE_TOPAZ_PRESETS) {
    for (const mode of ['light', 'dark'] as const) {
      const vars = mode === 'dark' ? preset.dark : preset.light;
      for (const key of PRESET_TOKEN_KEYS) {
        assert.ok(key in vars, `${preset.id}.${mode} 缺 ${key}`);
      }
    }
  }
});

test('背景与强调色为合法 hex，accent-soft 为 rgba', () => {
  for (const preset of BLUE_TOPAZ_PRESETS) {
    for (const mode of ['light', 'dark'] as const) {
      const vars = mode === 'dark' ? preset.dark : preset.light;
      for (const key of ['accent-color', 'accent-hover', 'brand-color', 'bg-app', 'bg-shell', 'bg-document']) {
        assert.match(vars[key], HEX, `${preset.id}.${mode}.${key} 非 6 位 hex`);
      }
      assert.match(vars['accent-soft'], /^rgba\(/, `${preset.id}.${mode}.accent-soft 非 rgba`);
    }
  }
});

test('getBlueTopazPresetById 命中与未命中', () => {
  assert.equal(getBlueTopazPresetById('avocado')?.labelEn, 'Avocado');
  assert.equal(getBlueTopazPresetById('nonexistent'), undefined);
});

test('blueTopazPresetOverrides 返回对应模式覆盖且不泄漏内部引用', () => {
  const light = blueTopazPresetOverrides('honey', 'light');
  const dark = blueTopazPresetOverrides('honey', 'dark');
  assert.ok(light && dark);
  assert.equal(light!['accent-color'], '#c9a227');
  assert.equal(dark!['accent-color'], '#e0c05a');
  // 返回副本，修改不影响预设本体
  light!['accent-color'] = '#000000';
  assert.equal(getBlueTopazPresetById('honey')!.light['accent-color'], '#c9a227');
  assert.equal(blueTopazPresetOverrides('nonexistent', 'light'), null);
});

test('blueTopazPresetThemeOverrides 展开为 blue-topaz / blue-topaz-dark 两键', () => {
  const overrides = blueTopazPresetThemeOverrides('autumn');
  assert.ok(overrides);
  assert.ok('blue-topaz' in overrides!);
  assert.ok('blue-topaz-dark' in overrides!);
  assert.equal(overrides!['blue-topaz']['accent-color'], '#c1440e');
  assert.equal(overrides!['blue-topaz-dark']['accent-color'], '#e8743c');
  assert.equal(blueTopazPresetThemeOverrides('nonexistent'), null);
});

test('六套预设强调色互异（避免雷同）', () => {
  const accents = BLUE_TOPAZ_PRESETS.map((p) => p.light['accent-color']);
  assert.equal(new Set(accents).size, 6);
});
