import {
  createPublicKey,
  type JsonWebKey,
  verify as verifySignature,
} from 'crypto';

// VER-283, CONTRAT-CLI §6.5 : jeton d'app ES256 d'un COMPTE DE SERVICE plateforme (le bastion), émis par le Hub.
// Il ouvre les routes d'administration du CRM, ce que la super-clé HMAC ouvrait, et jamais un espace client
// (la route issue-magic-link reste HMAC seul, voir le contrôleur). Vérifié à la main avec crypto : pas de dépendance.

export const HUB_SERVICE_AUDIENCE = 'crm';
export const HUB_SERVICE_DEFAULT_ISSUER = 'https://app.veridian.site';
export const HUB_SERVICE_DEFAULT_JWKS_URL =
  'https://app.veridian.site/.well-known/jwks.json';

const MAX_LIFETIME_S = 15 * 60;
const CLOCK_TOLERANCE_S = 30;
const JWKS_MAX_AGE_MS = 60 * 60 * 1000;
const JWKS_MIN_REFRESH_MS = 60 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 5000;

export type HubServiceJwk = JsonWebKey & { kid?: string };

export type HubServiceClaims = {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  exp?: unknown;
  iat?: unknown;
  jti?: unknown;
  scope?: unknown;
  email?: unknown;
  veridian_sujet?: unknown;
  veridian_compte?: unknown;
  veridian_org?: unknown;
};

export type HubServiceCheck =
  | { ok: true; compte: string; jti: string | null }
  | { ok: false; reason: string; unknownKid?: boolean; unavailable?: boolean };

export type HubServiceConfig = {
  enabled: boolean;
  issuer: string;
  jwksUrl: string;
};

// Fermée par défaut : la porte ne s'ouvre que si HUB_SERVICE_ENABLED=true (prod). Staging la laisse fermée.
export const readHubServiceConfig = (
  env: NodeJS.ProcessEnv = process.env,
): HubServiceConfig => ({
  enabled: env.HUB_SERVICE_ENABLED === 'true',
  issuer: env.HUB_SERVICE_ISSUER || HUB_SERVICE_DEFAULT_ISSUER,
  jwksUrl: env.HUB_SERVICE_JWKS_URL || HUB_SERVICE_DEFAULT_JWKS_URL,
});

const decodeSegment = (segment: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(segment, 'base64url').toString('utf8'),
    );

    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

// Signature, algorithme, émetteur, audience et expiration, dans cet ordre. Pas de claims métier ici.
export const verifyHubServiceToken = ({
  token,
  keys,
  issuer,
  audience,
  now = Date.now(),
}: {
  token: string;
  keys: HubServiceJwk[];
  issuer: string;
  audience: string;
  now?: number;
}): { ok: true; claims: HubServiceClaims } | { ok: false; reason: string; unknownKid?: boolean } => {
  const parts = token.split('.');

  if (parts.length !== 3) {
    return { ok: false, reason: 'format' };
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeSegment(headerPart);
  const payload = decodeSegment(payloadPart);

  if (header === null || payload === null) {
    return { ok: false, reason: 'format' };
  }

  if (header.alg !== 'ES256') {
    return { ok: false, reason: 'alg' };
  }

  const cle = keys.find(
    (key) => key.kid === header.kid && key.kty === 'EC' && key.crv === 'P-256',
  );

  if (!cle) {
    return { ok: false, reason: 'kid_inconnu', unknownKid: true };
  }

  const signee = verifySignature(
    'sha256',
    Buffer.from(`${headerPart}.${payloadPart}`),
    {
      key: createPublicKey({ key: cle, format: 'jwk' }),
      dsaEncoding: 'ieee-p1363',
    },
    Buffer.from(signaturePart, 'base64url'),
  );

  if (!signee) {
    return { ok: false, reason: 'signature' };
  }

  if (payload.iss !== issuer) {
    return { ok: false, reason: 'iss' };
  }

  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];

  if (!audiences.includes(audience)) {
    return { ok: false, reason: 'aud' };
  }

  if (
    typeof payload.exp !== 'number' ||
    now / 1000 - CLOCK_TOLERANCE_S >= payload.exp
  ) {
    return { ok: false, reason: 'expire' };
  }

  return { ok: true, claims: payload as HubServiceClaims };
};

const scopesAcceptes = (method: string): string[] =>
  method.toUpperCase() === 'GET'
    ? ['apps:lecture:crm', 'apps:ecriture:crm']
    : ['apps:ecriture:crm'];

// Claims métier : un compte plateforme, sujet service, sans email, portée suffisante pour la méthode.
export const checkHubServiceClaims = ({
  claims,
  method,
}: {
  claims: HubServiceClaims;
  method: string;
}): HubServiceCheck => {
  const refus = (reason: string): HubServiceCheck => ({ ok: false, reason });

  if (claims.veridian_sujet !== 'service') {
    return refus(
      claims.veridian_sujet === 'personne' ? 'sujet_personne' : 'sujet_inconnu',
    );
  }

  if (claims.email !== undefined) {
    return refus('email_present');
  }

  // Un compte d'organisation n'administre que ses espaces : jamais les routes de plateforme.
  if (claims.veridian_org !== undefined && claims.veridian_org !== null) {
    return refus('compte_organisation');
  }

  if (
    typeof claims.veridian_compte !== 'string' ||
    typeof claims.sub !== 'string' ||
    claims.veridian_compte !== claims.sub
  ) {
    return refus('compte_incoherent');
  }

  if (
    typeof claims.iat === 'number' &&
    typeof claims.exp === 'number' &&
    claims.exp - claims.iat > MAX_LIFETIME_S
  ) {
    return refus('duree_trop_longue');
  }

  const scopes =
    typeof claims.scope === 'string' ? claims.scope.split(/\s+/) : [];

  if (!scopesAcceptes(method).some((scope) => scopes.includes(scope))) {
    return refus('portee_absente');
  }

  return {
    ok: true,
    compte: claims.veridian_compte,
    jti: typeof claims.jti === 'string' ? claims.jti : null,
  };
};

type JwksEntry = { keys: HubServiceJwk[]; fetchedAt: number };
const jwksParUrl = new Map<string, JwksEntry>();

// Clés du Hub, cache par URL. Une clé inconnue relance la lecture, au plus une fois par minute (rotation).
const lireCles = async (
  url: string,
  forcer: boolean,
): Promise<HubServiceJwk[] | null> => {
  const entree = jwksParUrl.get(url);
  const age = entree ? Date.now() - entree.fetchedAt : Infinity;

  if (
    entree &&
    age < JWKS_MAX_AGE_MS &&
    (!forcer || age < JWKS_MIN_REFRESH_MS)
  ) {
    return entree.keys;
  }

  try {
    const reponse = await fetch(url, {
      signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS),
    });

    if (!reponse.ok) {
      throw new Error(`HTTP ${reponse.status}`);
    }

    const corps = (await reponse.json()) as { keys?: HubServiceJwk[] };

    jwksParUrl.set(url, { keys: corps.keys ?? [], fetchedAt: Date.now() });

    return corps.keys ?? [];
  } catch {
    // Une clé connue reste utilisable : pas de coupure des agents si le Hub répond mal une minute.
    return entree?.keys ?? null;
  }
};

export const verifyHubServiceCall = async ({
  token,
  method,
  issuer,
  jwksUrl,
}: {
  token: string;
  method: string;
  issuer: string;
  jwksUrl: string;
}): Promise<HubServiceCheck> => {
  const cles = await lireCles(jwksUrl, false);

  if (!cles) {
    return { ok: false, reason: 'jwks_injoignable', unavailable: true };
  }

  let check = verifyHubServiceToken({
    token,
    keys: cles,
    issuer,
    audience: HUB_SERVICE_AUDIENCE,
  });

  if (!check.ok && check.unknownKid) {
    const rafraichies = await lireCles(jwksUrl, true);

    if (!rafraichies) {
      return { ok: false, reason: 'jwks_injoignable', unavailable: true };
    }

    check = verifyHubServiceToken({
      token,
      keys: rafraichies,
      issuer,
      audience: HUB_SERVICE_AUDIENCE,
    });
  }

  if (!check.ok) {
    return { ok: false, reason: check.reason };
  }

  return checkHubServiceClaims({ claims: check.claims, method });
};
