import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

// Clé des cookies de transaction, dérivée d'APP_SECRET (HKDF-SHA256). Une clé propre à ce module : rien d'autre
// ne se signe avec elle.
export const deriveHubOidcCookieKey = (appSecret: string): Buffer =>
  Buffer.from(
    hkdfSync('sha256', appSecret, '', 'veridian-hub-oidc-cookies', 32),
  );

const toBase64Url = (value: string) => Buffer.from(value, 'utf8').toString('base64url');

const signature = (key: Buffer, body: string) =>
  createHmac('sha256', key).update(body).digest('base64url');

export const signCookieValue = (
  key: Buffer,
  payload: Record<string, unknown>,
): string => {
  const body = toBase64Url(JSON.stringify(payload));

  return `${body}.${signature(key, body)}`;
};

// Retourne le contenu, ou null si le cookie manque, est altéré, signé avec une autre clé ou expiré.
export const readSignedCookieValue = <T extends { exp: number }>(
  key: Buffer,
  raw: string | undefined,
  now = Date.now(),
): T | null => {
  if (!raw) {
    return null;
  }

  const parts = raw.split('.');

  if (parts.length !== 2) {
    return null;
  }

  const [body, given] = parts;
  const expected = Buffer.from(signature(key, body));
  const received = Buffer.from(given);

  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;

    return typeof payload.exp === 'number' && payload.exp > now ? payload : null;
  } catch {
    return null;
  }
};
