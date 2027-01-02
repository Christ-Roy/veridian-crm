import { Logger } from '@nestjs/common';
import { generateKeyPairSync, randomUUID, sign as signer } from 'crypto';

import { VeridianHubSsoController } from 'src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller';

// VER-283, CONTRAT-CLI §6.5 : jeton de compte de service (bastion) ES256, émis par le Hub, audience crm.
const ISSUER = 'https://hub.test';
const SUJET = '48e3328a-0dd8-4369-a335-4d02c1f975c4';

const jwksParUrl = new Map<string, unknown[]>();

const genererCle = (kid: string) => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });

  return {
    privateKey,
    jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig' },
  };
};

type Cle = ReturnType<typeof genererCle>;

const base64url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

// Les claims passés à undefined disparaissent : on retire ainsi un claim précis.
const jeton = ({
  cle,
  claims = {},
  maintenant = Math.floor(Date.now() / 1000),
  enteteAutre = {},
}: {
  cle: Cle;
  claims?: Record<string, unknown>;
  maintenant?: number;
  enteteAutre?: Record<string, unknown>;
}) => {
  const corps = {
    iss: ISSUER,
    aud: 'crm',
    sub: SUJET,
    veridian_sujet: 'service',
    veridian_compte: SUJET,
    scope: 'apps:ecriture:crm',
    client_id: SUJET,
    jti: randomUUID(),
    iat: maintenant,
    exp: maintenant + 600,
    ...claims,
  };
  const entete = { alg: 'ES256', typ: 'JWT', kid: cle.jwk.kid, ...enteteAutre };
  const donnees = `${base64url(entete)}.${base64url(corps)}`;
  const signature = signer('sha256', Buffer.from(donnees), {
    key: cle.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');

  return `${donnees}.${signature}`;
};

const monterFetch = () => {
  jest.spyOn(global, 'fetch').mockImplementation((async (url: string) => ({
    ok: jwksParUrl.has(String(url)),
    status: jwksParUrl.has(String(url)) ? 200 : 503,
    json: async () => ({ keys: jwksParUrl.get(String(url)) ?? [] }),
  })) as unknown as typeof fetch);
};

type ReponseDeTest = {
  statusCode: number;
  body: unknown;
  status: jest.Mock;
  json: jest.Mock;
};

const reponse = (): ReponseDeTest => {
  const r: ReponseDeTest = {
    statusCode: 200,
    body: undefined,
    status: jest.fn((code: number) => {
      r.statusCode = code;

      return r;
    }),
    json: jest.fn((body: unknown) => {
      r.body = body;

      return r;
    }),
  };

  return r;
};

const requete = (
  method: string,
  originalUrl: string,
  token: string | undefined,
) => ({
  method,
  originalUrl,
  headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  rawBody: Buffer.alloc(0),
});

// Un jeton admis par la porte, quel que soit le jeu de clés : un jeton d'une route HMAC est refusé avant.
const monter = (cles: Cle[], url = `https://jwks.test/${randomUUID()}`) => {
  jwksParUrl.set(url, cles.map((cle) => cle.jwk));
  process.env.HUB_SERVICE_ENABLED = 'true';
  process.env.HUB_SERVICE_ISSUER = ISSUER;
  process.env.HUB_SERVICE_JWKS_URL = url;

  const sso = { issueMagicLinkUrl: jest.fn(async () => 'https://crm.test/x') };
  const controleur = new VeridianHubSsoController(
    sso as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const porte = (
    req: ReturnType<typeof requete>,
    res: ReturnType<typeof reponse>,
  ) =>
    (
      controleur as unknown as {
        isAuthenticHubCall: (
          r: unknown,
          s: unknown,
          b: Buffer,
          o?: { allowServiceToken: boolean },
        ) => Promise<boolean>;
      }
    ).isAuthenticHubCall(req, res, Buffer.alloc(0));

  return { controleur, sso, porte };
};

describe('compte de service du Hub sur les routes d administration (VER-283)', () => {
  let cle: Cle;
  let logLog: jest.SpyInstance;
  let logWarn: jest.SpyInstance;

  beforeEach(() => {
    cle = genererCle('k-hub-1');
    logLog = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    logWarn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    monterFetch();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.HUB_SERVICE_ENABLED;
    delete process.env.HUB_SERVICE_ISSUER;
    delete process.env.HUB_SERVICE_JWKS_URL;
  });

  it('accepte un jeton valide et journalise veridian_compte et jti', async () => {
    const { porte } = monter([cle]);
    const token = jeton({ cle });
    const jti = (JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { jti: string }).jti;
    const res = reponse();

    expect(await porte(requete('POST', '/api/tenants/provision', token), res)).toBe(true);
    expect(res.status).not.toHaveBeenCalled();
    const journal = logLog.mock.calls.map((args) => String(args[0])).join('\n');

    expect(journal).toContain(SUJET);
    expect(journal).toContain(jti);
  });

  it('accepte la lecture sur un GET, refuse la même portée de lecture sur un POST', async () => {
    const { porte } = monter([cle]);
    const lecture = jeton({ cle, claims: { scope: 'apps:lecture:crm' } });

    expect(await porte(requete('GET', '/api/hub/users', lecture), reponse())).toBe(true);

    const res = reponse();

    expect(await porte(requete('POST', '/api/tenants/provision', lecture), res)).toBe(false);
    expect(res.statusCode).toBe(401);
  });

  it('refuse aud notifuse', async () => {
    const { porte } = monter([cle]);
    const res = reponse();

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, claims: { aud: 'notifuse' } })), res)).toBe(false);
    expect(res.body).toEqual({ error: 'invalid_service_token' });
  });

  it('refuse une portée absente', async () => {
    const { porte } = monter([cle]);
    const res = reponse();

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, claims: { scope: 'apps:ecriture:notifuse' } })), res)).toBe(false);
    expect(res.statusCode).toBe(401);
    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, claims: { scope: undefined } })), reponse())).toBe(false);
  });

  it('refuse veridian_sujet personne, et un sujet absent', async () => {
    const { porte } = monter([cle]);

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, claims: { veridian_sujet: 'personne' } })), reponse())).toBe(false);
    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, claims: { veridian_sujet: undefined } })), reponse())).toBe(false);
  });

  it('refuse un jeton expiré', async () => {
    const { porte } = monter([cle]);
    const maintenant = Math.floor(Date.now() / 1000);
    const expire = jeton({ cle, maintenant: maintenant - 3600 });

    expect(await porte(requete('POST', '/api/tenants/provision', expire), reponse())).toBe(false);
  });

  it('refuse un jeton d une durée supérieure à 15 minutes', async () => {
    const { porte } = monter([cle]);
    const longue = jeton({ cle, claims: { exp: Math.floor(Date.now() / 1000) + 3600 } });

    expect(await porte(requete('POST', '/api/tenants/provision', longue), reponse())).toBe(false);
  });

  it('refuse un en-tête qui annonce un autre algorithme, même signé par la bonne clé', async () => {
    const { porte } = monter([cle]);

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, enteteAutre: { alg: 'RS256' } })), reponse())).toBe(false);
  });

  it('refuse une signature faite par une autre clé, même kid', async () => {
    const { porte } = monter([cle]);
    const intrus = genererCle(cle.jwk.kid);

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle: intrus })), reponse())).toBe(false);
  });

  it('refuse un émetteur faux', async () => {
    const { porte } = monter([cle]);

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, claims: { iss: 'https://pirate.test' } })), reponse())).toBe(false);
  });

  it('refuse un compte d organisation et un jeton qui porte un email', async () => {
    const { porte } = monter([cle]);

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, claims: { veridian_org: '99999999-9999-4999-8999-999999999999' } })), reponse())).toBe(false);
    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, claims: { email: 'quelqu.un@exemple.test' } })), reponse())).toBe(false);
  });

  it('refuse un compte dont veridian_compte diffère du sub', async () => {
    const { porte } = monter([cle]);

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle, claims: { veridian_compte: 'autre' } })), reponse())).toBe(false);
  });

  it('refuse tout jeton quand la porte est fermée (staging)', async () => {
    const { porte } = monter([cle]);

    process.env.HUB_SERVICE_ENABLED = 'false';
    const res = reponse();

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle })), res)).toBe(false);
    expect(res.body).toEqual({ error: 'service_token_disabled' });
  });

  it('refuse un Bearer mal formé sans jamais repasser en HMAC', async () => {
    const { porte } = monter([cle]);
    const req = { method: 'POST', originalUrl: '/api/tenants/provision', headers: { authorization: 'Basic abc' }, rawBody: Buffer.alloc(0) };
    const res = reponse();

    expect(await porte(req, res)).toBe(false);
    expect(res.statusCode).toBe(401);
  });

  it('répond 503 quand les clés du Hub sont injoignables', async () => {
    const { porte } = monter([cle], 'https://jwks-absent.test/inconnu');

    // monter enregistre les clés pour son URL : on la retire pour simuler un Hub injoignable.
    jwksParUrl.delete('https://jwks-absent.test/inconnu');
    const res = reponse();

    expect(await porte(requete('POST', '/api/tenants/provision', jeton({ cle })), res)).toBe(false);
    expect(res.statusCode).toBe(503);
    expect(logWarn).toHaveBeenCalled();
  });

  it.each(['listApiKeys', 'createApiKey', 'revokeApiKey'] as const)(
    'les clés API refusent le jeton de service (%s, VER-276)',
    async (route) => {
      const { controleur } = monter([cle]);
      const res = reponse();

      await controleur[route](
        requete('POST', '/api/hub/api-keys', jeton({ cle })) as never,
        res as never,
      );

      expect(res.statusCode).toBe(403);
      expect(res.body).toEqual({ error: 'service_token_not_allowed' });
    },
  );

  it('issue-magic-link refuse le jeton de service (HMAC seul) et n ouvre aucune session', async () => {
    const { controleur, sso } = monter([cle]);
    const res = reponse();

    await controleur.issueMagicLink(
      requete('POST', '/api/sso/issue-magic-link', jeton({ cle })) as never,
      res as never,
    );

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'service_token_not_allowed' });
    expect(sso.issueMagicLinkUrl).not.toHaveBeenCalled();
  });
});
