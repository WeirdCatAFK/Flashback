import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSafeThemeValue } from '../../src/ui/utils/customThemes.js';
import { fontChoices, screenTextureChoices, cardTextureChoices } from '../../src/ui/utils/themePresets.js';
import { ADVANCED_THEME_RULES } from '../../src/ui/utils/advancedThemes.js';
import fs from 'node:fs';
import { ADVANCED_THEMES, DEFAULT_FONTS, themeGroup } from '../../src/ui/utils/themes.js';

const t = (s) => s;

test('every Advanced theme id has its rule', () => {
  assert.deepEqual(ADVANCED_THEME_RULES.map((r) => r.name), ADVANCED_THEMES);
});

test('the default fonts match the :root fonts of index.css', () => {
  const css = fs.readFileSync(new URL('../../src/ui/index.css', import.meta.url), 'utf8');
  for (const key of ['--font-sans', '--font-mono']) {
    assert.ok(css.includes(`${key}: ${DEFAULT_FONTS[key]};`), key);
  }
});

test('a custom theme goes to Advanced once it changes a font, the shape, the motion or a texture', () => {
  const custom = (colors) => [{ name: 'mine', colors: { '--color-bg-editor': 'light', ...colors } }];
  assert.equal(themeGroup('mine', custom({})), 'light');
  assert.equal(themeGroup('mine', custom({ '--color-bg-editor': 'dark' })), 'dark');
  assert.equal(themeGroup('mine', custom({ ...DEFAULT_FONTS, '--roundness': '1', '--motion': '1.0', '--texture-screen': 'none' })), 'light');
  assert.equal(themeGroup('mine', custom({ '--texture-card': 'linear-gradient(red, blue)' })), 'advanced');
  assert.equal(themeGroup('mine', custom({ '--roundness': '0' })), 'advanced');
  assert.equal(themeGroup('mine', custom({ '--motion': '1.6' })), 'advanced');
  assert.equal(themeGroup('mine', custom({ '--font-card': 'Georgia, serif' })), 'advanced');
  assert.equal(themeGroup('blueprint', []), 'advanced');
});

test('every preset and example value passes the theme value filter', () => {
  const presets = [...fontChoices(t), ...screenTextureChoices(t), ...cardTextureChoices(t)].map((c) => c.value);
  const examples = ADVANCED_THEME_RULES.flatMap((e) => Object.values(e.colors));
  for (const value of [...presets, ...examples]) assert.ok(isSafeThemeValue(value), value);
});

test('a value that would break out of the rule is refused', () => {
  for (const value of ['red; } body { display: none', 'red /* rest', '<style>', '\\7d red']) {
    assert.equal(isSafeThemeValue(value), false, value);
  }
});

test('a value that would load a remote resource is refused', () => {
  for (const value of [
    'url(https://example.com/a.png)',
    'url("//example.com/a.png")',
    'image-set("https://example.com/a.png" 1x)',
    'url("data:image/png;base64,AA"), url(https://example.com/b.png)',
    'URL(http://example.com)',
  ]) {
    assert.equal(isSafeThemeValue(value), false, value);
  }
});

test('an inline image and ordinary CSS values are allowed', () => {
  for (const value of ['#1b6e43', 'url("data:image/png;base64,AA==")', 'rgba(0, 0, 0, 0.5)', '0 1px 3px rgba(0,0,0,.08)', '"Noto Sans", sans-serif', '1.5',
    "url('data:image/svg+xml,%3Csvg%3E%3C/svg%3E')"]) {
    assert.equal(isSafeThemeValue(value), true, value);
  }
});
