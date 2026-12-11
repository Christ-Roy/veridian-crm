import { HUB_OIDC_LOGOUT_EVENT } from 'src/engine/core-modules/veridian-hub-oidc/constants/veridian-hub-oidc.constant';
import { verifyHubLogoutToken } from 'src/engine/core-modules/veridian-hub-oidc/utils/verifier-logout-token.util';
import { makeEcKey, signJws } from 'src/engine/core-modules/veridian-hub-oidc/test-support/fake-hub-oidc';

// Déconnexion back-channel : chaque refus est vu échouer avant d'être cru (CONTRAT-HUB §6bis.8, VER-275).
describe('logout_token du Hub (back-channel)', () => {
  const ISSUER = 'https://app.veridian.site/oidc';
  const AUDIENCE = 'crm-test';
  const key = makeEcKey('hub-logout');
  const now = Math.floor(Date.now() / 1000);
  const valide = () => ({
    iss: ISSUER,
    aud: AUDIENCE,
    iat: now,
    jti: 'jeton-1',
    sub: 'hub-user-1',
    events: { [HUB_OIDC_LOGOUT_EVENT]: {} },
  });
  const verifier = (token: string, keys = [key.jwk]) =>
    verifyHubLogoutToken(token, { issuer: ISSUER, audience: AUDIENCE, keys, now });

  it('accepte un logout_token conforme et rend sub et jti', () => {
    expect(verifier(signJws(key, valide(), 'logout+jwt'))).toEqual({
      sub: 'hub-user-1',
      sid: undefined,
      jti: 'jeton-1',
    });
  });

  it('refuse une signature faite par une autre clé', () => {
    const autre = makeEcKey('hub-logout');

    expect(() => verifier(signJws(autre, valide()))).toThrow('signature fausse');
  });

  it('refuse un alg autre que ES256 (none, HS256)', () => {
    const body = Buffer.from(JSON.stringify(valide())).toString('base64url');
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', kid: 'hub-logout' })).toString('base64url')}.${body}.`;
    const hs = `${Buffer.from(JSON.stringify({ alg: 'HS256', kid: 'hub-logout' })).toString('base64url')}.${body}.abc`;

    expect(() => verifier(none)).toThrow('algorithme refusé');
    expect(() => verifier(hs)).toThrow('algorithme refusé');
  });

  it('refuse un mauvais émetteur', () => {
    expect(() => verifier(signJws(key, { ...valide(), iss: 'https://evil.example' }))).toThrow('émetteur inattendu');
  });

  it('refuse une mauvaise audience', () => {
    expect(() => verifier(signJws(key, { ...valide(), aud: 'autre-client' }))).toThrow('audience inattendue');
  });

  it('refuse un jeton trop ancien ou exp dépassé', () => {
    expect(() => verifier(signJws(key, { ...valide(), iat: now - 3600 }))).toThrow('hors de sa fenêtre');
    expect(() => verifier(signJws(key, { ...valide(), exp: now - 5 }))).toThrow('expiré');
  });

  it('refuse un jeton sans l’événement back-channel', () => {
    expect(() => verifier(signJws(key, { ...valide(), events: {} }))).toThrow('événement absent');
  });

  it('refuse un nonce (un id_token détourné ne vaut pas déconnexion)', () => {
    expect(() => verifier(signJws(key, { ...valide(), nonce: 'n' }))).toThrow('nonce interdit');
  });

  it('refuse sans jti, et sans sub ni sid', () => {
    const { jti: _jti, ...sansJti } = valide();
    const { sub: _sub, ...sansSub } = valide();

    expect(() => verifier(signJws(key, sansJti))).toThrow('jti absent');
    expect(() => verifier(signJws(key, sansSub))).toThrow('ni sub ni sid');
  });

  it('refuse un typ inattendu et une clé inconnue', () => {
    expect(() => verifier(signJws(key, valide(), 'JWT'))).toThrow('typ inattendu');
    expect(() => verifier(signJws(makeEcKey('inconnue'), valide()))).toThrow('clé inconnue');
  });
});
