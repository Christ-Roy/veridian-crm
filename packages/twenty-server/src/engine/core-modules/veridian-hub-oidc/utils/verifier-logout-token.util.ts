import { createPublicKey, type JsonWebKey, verify } from 'node:crypto';

import {
  HUB_OIDC_LOGOUT_CLOCK_SKEW_S,
  HUB_OIDC_LOGOUT_EVENT,
  HUB_OIDC_LOGOUT_MAX_AGE_S,
} from 'src/engine/core-modules/veridian-hub-oidc/constants/veridian-hub-oidc.constant';

// Back-Channel Logout 1.0 : le Hub signe en ES256, et seul cet algorithme passe (ni « none », ni HS256 avec la clé
// publique comme secret). Pur : les clés sont des paramètres, donc testables sans réseau.
export type HubLogoutTarget = { sub?: string; sid?: string; jti: string };

export type HubLogoutTokenKeys = (JsonWebKey & { kid?: string })[];

export type VerifyHubLogoutTokenParams = {
  issuer: string;
  audience: string;
  keys: HubLogoutTokenKeys;
  now?: number;
};

const decodeSegment = (segment: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('segment JWT invalide');
  }

  return value as Record<string, unknown>;
};

const pickKey = (keys: HubLogoutTokenKeys, kid: unknown) => {
  if (typeof kid === 'string') {
    return keys.find((key) => key.kid === kid);
  }

  return keys.length === 1 ? keys[0] : undefined;
};

export const verifyHubLogoutToken = (
  token: string,
  { issuer, audience, keys, now = Math.floor(Date.now() / 1000) }: VerifyHubLogoutTokenParams,
): HubLogoutTarget => {
  const parts = token.split('.');

  if (parts.length !== 3) {
    throw new Error('logout_token mal formé');
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeSegment(headerPart);

  if (header.alg !== 'ES256') {
    throw new Error('algorithme refusé');
  }

  if (header.typ !== undefined && header.typ !== 'logout+jwt') {
    throw new Error('typ inattendu');
  }

  const jwk = pickKey(keys, header.kid);

  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256') {
    throw new Error('clé inconnue');
  }

  const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
  const signed = verify(
    'sha256',
    Buffer.from(`${headerPart}.${payloadPart}`),
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(signaturePart, 'base64url'),
  );

  if (!signed) {
    throw new Error('signature fausse');
  }

  const payload = decodeSegment(payloadPart);

  if (payload.iss !== issuer) {
    throw new Error('émetteur inattendu');
  }

  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];

  if (!audiences.includes(audience)) {
    throw new Error('audience inattendue');
  }

  if (typeof payload.iat !== 'number') {
    throw new Error('iat absent');
  }

  if (
    payload.iat > now + HUB_OIDC_LOGOUT_CLOCK_SKEW_S ||
    now - payload.iat > HUB_OIDC_LOGOUT_MAX_AGE_S
  ) {
    throw new Error('logout_token hors de sa fenêtre');
  }

  if (typeof payload.exp === 'number' && payload.exp <= now) {
    throw new Error('logout_token expiré');
  }

  const events = payload.events;

  if (!events || typeof events !== 'object' || !(HUB_OIDC_LOGOUT_EVENT in events)) {
    throw new Error('événement absent');
  }

  // Un logout_token ne porte jamais de nonce : un id_token détourné ne vaut pas déconnexion.
  if (payload.nonce !== undefined) {
    throw new Error('nonce interdit');
  }

  if (typeof payload.jti !== 'string' || payload.jti.length === 0) {
    throw new Error('jti absent');
  }

  const sub = typeof payload.sub === 'string' ? payload.sub : undefined;
  const sid = typeof payload.sid === 'string' ? payload.sid : undefined;

  if (!sub && !sid) {
    throw new Error('ni sub ni sid');
  }

  return { sub, sid, jti: payload.jti };
};
