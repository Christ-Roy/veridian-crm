import { deriveHubOidcCookieKey, readSignedCookieValue, signCookieValue } from 'src/engine/core-modules/veridian-hub-oidc/utils/signed-cookie.util';

describe('cookie de transaction OIDC signé (VER-275)', () => {
  const key = deriveHubOidcCookieKey('secret-de-test');
  const future = Date.now() + 60_000;

  it('relit une transaction intacte', () => {
    const raw = signCookieValue(key, { state: 'e', exp: future });

    expect(readSignedCookieValue<{ state: string; exp: number }>(key, raw)?.state).toBe('e');
  });

  it('refuse un corps altéré', () => {
    const raw = signCookieValue(key, { state: 'e', exp: future });
    const [, sig] = raw.split('.');
    const forged = Buffer.from(JSON.stringify({ state: 'autre', exp: future })).toString('base64url');

    expect(readSignedCookieValue(key, `${forged}.${sig}`)).toBeNull();
  });

  it('refuse une signature faite avec une autre clé', () => {
    const autre = deriveHubOidcCookieKey('autre-secret');

    expect(readSignedCookieValue(key, signCookieValue(autre, { state: 'e', exp: future }))).toBeNull();
  });

  it('refuse une transaction expirée, un cookie absent ou mal formé', () => {
    expect(readSignedCookieValue(key, signCookieValue(key, { exp: Date.now() - 1 }))).toBeNull();
    expect(readSignedCookieValue(key, undefined)).toBeNull();
    expect(readSignedCookieValue(key, 'sans-point')).toBeNull();
  });
});
