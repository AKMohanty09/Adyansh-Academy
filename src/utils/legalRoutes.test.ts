import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_BUSINESS_IDENTITY,
  LEGAL_PAGE_ROUTES,
  getLegalPagePath,
  parseLegalPageFromPath,
  resolveBusinessIdentity,
} from './legalRoutes.ts';

test('parseLegalPageFromPath maps canonical and alias routes accurately', () => {
  assert.equal(parseLegalPageFromPath('/about'), 'about');
  assert.equal(parseLegalPageFromPath('/about-us/'), 'about');
  assert.equal(parseLegalPageFromPath('/contact'), 'contact');
  assert.equal(parseLegalPageFromPath('/contact-us'), 'contact');
  assert.equal(parseLegalPageFromPath('/terms'), 'terms');
  assert.equal(parseLegalPageFromPath('/terms-of-service'), 'terms');
  assert.equal(parseLegalPageFromPath('/privacy'), 'privacy');
  assert.equal(parseLegalPageFromPath('/privacy-policy'), 'privacy');
  assert.equal(parseLegalPageFromPath('/refund-policy'), 'refund');
  assert.equal(parseLegalPageFromPath('/no-refund-policy'), 'refund');
  assert.equal(parseLegalPageFromPath('/refund'), 'refund');
  assert.equal(parseLegalPageFromPath('/shipping-policy'), 'shipping');
  assert.equal(parseLegalPageFromPath('/delivery'), 'shipping');
  assert.equal(parseLegalPageFromPath('/'), null);
  assert.equal(parseLegalPageFromPath('/miniapp'), null);
});

test('all configured footer routes resolve back to their own slug', () => {
  assert.equal(LEGAL_PAGE_ROUTES.length, 6);
  for (const route of LEGAL_PAGE_ROUTES) {
    assert.equal(parseLegalPageFromPath(route.path), route.slug);
    assert.equal(getLegalPagePath(route.slug), route.path);
  }
});

test('resolveBusinessIdentity falls back cleanly to supportContact email and defaults', () => {
  const fromLegacy = resolveBusinessIdentity(undefined, 'help@example.edu');
  assert.equal(fromLegacy.supportEmail, 'help@example.edu');
  assert.equal(fromLegacy.ownerName, DEFAULT_BUSINESS_IDENTITY.ownerName);

  const custom = resolveBusinessIdentity(
    {
      ownerName: '  Test Owner  ',
      supportEmail: '  owner@academy.in  ',
      supportPhone: ' +91 90000 00000 ',
      businessAddress: ' Test Address ',
      supportAvailability: ' Mon-Fri 10-6 ',
    },
    'old@example.edu',
  );
  assert.equal(custom.ownerName, 'Test Owner');
  assert.equal(custom.supportEmail, 'owner@academy.in');
  assert.equal(custom.supportPhone, '+91 90000 00000');
  assert.equal(custom.businessAddress, 'Test Address');
  assert.equal(custom.supportAvailability, 'Mon-Fri 10-6');
});
