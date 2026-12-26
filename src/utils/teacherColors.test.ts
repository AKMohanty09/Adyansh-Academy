import test from 'node:test';
import assert from 'node:assert/strict';
import { pickUniqueTeacherPalette, resolveTeacherColors, TEACHER_PALETTES } from './teacherColors';

test('pickUniqueTeacherPalette assigns distinct colors across consecutive teachers', () => {
  const used: Array<{ bgColor: string; bgColorDark: string }> = [];
  for (let i = 0; i < TEACHER_PALETTES.length; i += 1) {
    const next = pickUniqueTeacherPalette(used, i);
    assert.ok(!used.some((u) => u.bgColor === next.bgColor), `duplicate color assigned at index ${i}`);
    used.push(next);
  }
  assert.equal(new Set(used.map((u) => u.bgColor)).size, TEACHER_PALETTES.length);
  assert.equal(new Set(used.map((u) => u.bgColorDark)).size, TEACHER_PALETTES.length);
});

test('resolveTeacherColors preserves explicit hex colors and falls back deterministically', () => {
  const explicit = resolveTeacherColors({
    id: 'tch_1',
    fullName: 'Anita Sharma',
    bgColor: '#eaf5ff',
    bgColorDark: '#132638',
  });
  assert.equal(explicit.bgLight, '#EAF5FF');
  assert.equal(explicit.bgDark, '#132638');

  const fallbackA = resolveTeacherColors({ id: 'tch_99', fullName: 'Ravi Kumar' });
  const fallbackB = resolveTeacherColors({ id: 'tch_99', fullName: 'Ravi Kumar' });
  assert.equal(fallbackA.bgLight, fallbackB.bgLight);
  assert.equal(fallbackA.bgDark, fallbackB.bgDark);
});
