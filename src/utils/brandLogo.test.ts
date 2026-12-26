import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBrandLogos, resolveThemeLogo } from './brandLogo';

test('resolveBrandLogos picks distinct light and dark logos when both are provided', () => {
  const res = resolveBrandLogos({
    logoUrl: 'https://cdn.example.com/legacy.png',
    logoUrlLight: 'https://cdn.example.com/light.png',
    logoUrlDark: 'https://cdn.example.com/dark.png',
  });

  assert.equal(res.lightSrc, 'https://cdn.example.com/light.png');
  assert.equal(res.darkSrc, 'https://cdn.example.com/dark.png');
  assert.equal(res.primarySrc, 'https://cdn.example.com/light.png');
});

test('resolveBrandLogos falls back cleanly when only one mode logo or legacy logo is set', () => {
  const lightOnly = resolveBrandLogos({ logoUrlLight: 'https://cdn.example.com/light.png' });
  assert.equal(lightOnly.lightSrc, 'https://cdn.example.com/light.png');
  assert.equal(lightOnly.darkSrc, 'https://cdn.example.com/light.png');

  const darkOnly = resolveBrandLogos({ logoUrlDark: 'https://cdn.example.com/dark.png' });
  assert.equal(darkOnly.lightSrc, 'https://cdn.example.com/dark.png');
  assert.equal(darkOnly.darkSrc, 'https://cdn.example.com/dark.png');

  const legacyOnly = resolveBrandLogos({ logoUrl: '/api/media/logo-1' });
  assert.equal(legacyOnly.lightSrc, '/api/media/logo-1');
  assert.equal(legacyOnly.darkSrc, '/api/media/logo-1');
});

test('resolveThemeLogo returns mode-appropriate URL and trims whitespace', () => {
  const brand = {
    logoUrlLight: '  https://cdn.example.com/light-logo.png  ',
    logoUrlDark: '  https://cdn.example.com/dark-logo.png  ',
  };

  assert.equal(resolveThemeLogo(brand, false), 'https://cdn.example.com/light-logo.png');
  assert.equal(resolveThemeLogo(brand, true), 'https://cdn.example.com/dark-logo.png');
  assert.equal(resolveThemeLogo(null, true), '');
});
