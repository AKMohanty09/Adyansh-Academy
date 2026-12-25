import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword } from './security.ts';
import {
  ADMIN_SESSION_COOKIE_NAME,
  REMEMBER_ME_MAX_AGE_SECONDS,
  REMEMBER_ME_TTL_MINUTES,
  buildAdminSessionCookie,
  extractAdminTokenFromRequest,
  isHttpsRequest,
  parseCookieHeader,
  resolveSessionTtlMinutes,
  validateAdminLoginCredentials,
  verifyCookieMutationOrigin,
} from './authCookies.ts';

describe('Admin cookie authentication & CSRF helpers', () => {
  it('parses cookies safely and extracts bearer before cookie', () => {
    const header = `foo=1; ${ADMIN_SESSION_COOKIE_NAME}=abc%2Edef; bar=2`;
    assert.equal(parseCookieHeader(header, ADMIN_SESSION_COOKIE_NAME), 'abc.def');
    assert.equal(parseCookieHeader(header, 'missing'), undefined);

    const fromBearer = extractAdminTokenFromRequest({
      headers: {
        authorization: 'Bearer bearer-tok',
        cookie: header,
      },
    });
    assert.deepEqual(fromBearer, { token: 'bearer-tok', viaCookie: false });

    const fromCookie = extractAdminTokenFromRequest({
      headers: { cookie: header },
    });
    assert.deepEqual(fromCookie, { token: 'abc.def', viaCookie: true });
  });

  it('builds session vs 30-day persistent vs cleared cookies for HTTPS and localhost HTTP', () => {
    const httpsRemember = buildAdminSessionCookie({
      token: 'tok.123',
      rememberMe: true,
      isHttps: true,
    });
    assert.match(httpsRemember, /HttpOnly/);
    assert.match(httpsRemember, /Secure/);
    assert.match(httpsRemember, /SameSite=None/);
    assert.match(httpsRemember, /Partitioned/);
    assert.match(httpsRemember, new RegExp(`Max-Age=${REMEMBER_ME_MAX_AGE_SECONDS}`));

    const httpsSessionOnly = buildAdminSessionCookie({
      token: 'tok.123',
      rememberMe: false,
      isHttps: true,
    });
    assert.doesNotMatch(httpsSessionOnly, /Max-Age=/);

    const httpCleared = buildAdminSessionCookie({
      clear: true,
      isHttps: false,
    });
    assert.match(httpCleared, /Max-Age=0/);
    assert.match(httpCleared, /SameSite=Lax/);
    assert.doesNotMatch(httpCleared, /Secure/);
  });

  it('detects HTTPS behind reverse proxy headers', () => {
    assert.equal(
      isHttpsRequest({ headers: { 'x-forwarded-proto': 'https' } }),
      true,
    );
    assert.equal(
      isHttpsRequest({ headers: { host: 'localhost:3000' } }),
      false,
    );
  });

  it('resolves token TTL based on rememberMe flag', () => {
    assert.equal(resolveSessionTtlMinutes(true, 120), REMEMBER_ME_TTL_MINUTES);
    assert.equal(resolveSessionTtlMinutes(false, 120), 120);
  });

  it('enforces CSRF header and origin matching on cookie mutations', () => {
    assert.equal(
      verifyCookieMutationOrigin({ method: 'GET', headers: {} }),
      true,
    );
    assert.equal(
      verifyCookieMutationOrigin({
        method: 'POST',
        headers: { origin: 'https://app.example.com', host: 'app.example.com' },
      }),
      false,
    );
    assert.equal(
      verifyCookieMutationOrigin({
        method: 'POST',
        headers: {
          'x-requested-with': 'XMLHttpRequest',
          origin: 'https://evil.example.com',
          host: 'app.example.com',
        },
      }),
      false,
    );
    assert.equal(
      verifyCookieMutationOrigin({
        method: 'POST',
        headers: {
          'x-requested-with': 'XMLHttpRequest',
          origin: 'https://app.example.com',
          'x-forwarded-host': 'app.example.com',
        },
      }),
      true,
    );
  });

  it('validates both email and password during admin login', () => {
    const storedAdmin = {
      id: 'adm-1',
      name: 'Principal Admin',
      email: 'principal@adyansh.in',
      role: 'Super Admin',
      avatarUrl: '/avatar.jpg',
      passwordHash: hashPassword('StrongPass!23'),
      createdAt: new Date().toISOString(),
    };

    // Wrong email + right password must fail
    assert.equal(
      validateAdminLoginCredentials({
        email: 'someoneelse@adyansh.in',
        password: 'StrongPass!23',
        envPass: '',
        storedAdmin,
      }),
      null,
    );

    // Right email (case-insensitive) + wrong password must fail
    assert.equal(
      validateAdminLoginCredentials({
        email: 'Principal@Adyansh.in',
        password: 'wrong',
        envPass: '',
        storedAdmin,
      }),
      null,
    );

    // Right email + right password succeeds
    const ok = validateAdminLoginCredentials({
      email: 'Principal@Adyansh.in',
      password: 'StrongPass!23',
      envPass: '',
      storedAdmin,
    });
    assert.equal(ok?.email, 'principal@adyansh.in');
    assert.equal(ok?.sub, 'adm-1');

    // Env passcode + matching ADMIN_EMAIL succeeds, mismatched email fails
    assert.equal(
      validateAdminLoginCredentials({
        email: 'wrong@adyansh.in',
        password: 'env-secret',
        envPass: 'env-secret',
        envEmail: 'ops@adyansh.in',
        storedAdmin: null,
      }),
      null,
    );
    const envOk = validateAdminLoginCredentials({
      email: 'OPS@adyansh.in',
      password: 'env-secret',
      envPass: 'env-secret',
      envEmail: 'ops@adyansh.in',
      storedAdmin: null,
    });
    assert.equal(envOk?.email, 'ops@adyansh.in');
  });
});
