import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  contrastRatio,
  deriveComplementaryPalette,
  pickDistinctCategoryPalette,
  SOFT_CATEGORY_PALETTES,
} from './iconColorAnalyzer.ts';
import {
  SUBJECT_PNG_ICONS,
  suggestSubjectIconByName,
  UNIFORM_SUBJECT_ICON_BG,
} from './subjectIcons.ts';

test('deriveComplementaryPalette generates soft high-contrast themes', () => {
  const palette = deriveComplementaryPalette({ r: 30, g: 144, b: 255 }, { isDarkLineIcon: true });
  assert.match(palette.bgLight, /^#[0-9A-F]{6}$/);
  assert.match(palette.bgDark, /^#[0-9A-F]{6}$/);
  assert.match(palette.accentHex, /^#[0-9A-F]{6}$/);

  // Deep navy (#1b2e6e) outlines must stay strongly legible on both light and dark tiles
  assert.ok(contrastRatio('#1B2E6E', palette.bgLight) >= 7, 'light tile must have strong navy contrast');
  assert.ok(contrastRatio('#1B2E6E', palette.bgDark) >= 6, 'dark-line icon tile must stay luminous in dark mode');

  const darkFillPalette = deriveComplementaryPalette({ r: 220, g: 80, b: 90 }, { isDarkLineIcon: false });
  assert.notEqual(darkFillPalette.bgLight, darkFillPalette.bgDark);
});

test('pickDistinctCategoryPalette cycles through distinct soft category palettes', () => {
  const p0 = pickDistinctCategoryPalette(0);
  const p1 = pickDistinctCategoryPalette(1);
  const pWrap = pickDistinctCategoryPalette(SOFT_CATEGORY_PALETTES.length);
  assert.notEqual(p0.bgLight, p1.bgLight);
  assert.equal(p0.bgLight, pWrap.bgLight);
});

test('all 19 uploaded subject PNG icons exist in public/, share uniform bg, and stay legible', () => {
  assert.equal(SUBJECT_PNG_ICONS.length, 19);
  const ids = new Set<string>();
  const paths = new Set<string>();

  for (const icon of SUBJECT_PNG_ICONS) {
    assert.ok(!ids.has(icon.id), `duplicate icon id: ${icon.id}`);
    assert.ok(!paths.has(icon.path), `duplicate icon path: ${icon.path}`);
    ids.add(icon.id);
    paths.add(icon.path);

    const diskPath = path.join(process.cwd(), 'public', icon.path.replace(/^\//, ''));
    assert.ok(fs.existsSync(diskPath), `missing PNG asset on disk: ${diskPath}`);
    assert.equal(icon.bgLight, UNIFORM_SUBJECT_ICON_BG, `${icon.id} must use uniform bgLight`);
    assert.equal(icon.bgDark, UNIFORM_SUBJECT_ICON_BG, `${icon.id} must use uniform bgDark`);
    assert.ok(contrastRatio('#1B2E6E', icon.bgLight) >= 10, `${icon.id} light contrast too low`);
    assert.ok(contrastRatio('#1B2E6E', icon.bgDark) >= 10, `${icon.id} dark contrast too low`);
  }

  assert.equal(suggestSubjectIconByName('Modern History').id, 'history');
  assert.equal(suggestSubjectIconByName('Odia Grammar').id, 'odia');
  assert.equal(suggestSubjectIconByName('Current Affairs Daily').id, 'current-affairs');
});
