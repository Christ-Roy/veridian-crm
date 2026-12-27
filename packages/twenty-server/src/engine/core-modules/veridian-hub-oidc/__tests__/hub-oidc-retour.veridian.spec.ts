import { HUB_OIDC_LOGOUT_EVENT } from 'src/engine/core-modules/veridian-hub-oidc/constants/veridian-hub-oidc.constant';
import { VeridianHubOidcController } from 'src/engine/core-modules/veridian-hub-oidc/controllers/veridian-hub-oidc.controller';
import { VeridianHubOidcClientService } from 'src/engine/core-modules/veridian-hub-oidc/services/veridian-hub-oidc-client.service';
import { type FakeHub, makeEcKey, signJws, startFakeHub } from 'src/engine/core-modules/veridian-hub-oidc/test-support/fake-hub-oidc';

// Le départ, le retour et la déconnexion back-channel passent par le vrai client (openid-client) face à un faux Hub.
// Chaque refus est vu échouer avant d'être cru : le test compte les appels au jeton, pour prouver qu'un refus local
// arrive avant tout échange.
const CLIENT_ID = 'crm-test';
const SERVER = 'https://crm.test.example';
const COOKIE_TX = 'veridian_hub_oidc_tx';

const makeResponse = () => {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    redirectedTo: undefined as string | undefined,
    cookies: {} as Record<string, string>,
    cleared: [] as string[],
    status(code: number) {
      response.statusCode = code;

      return response;
    },
    setHeader() {
      return response;
    },
    type() {
      return response;
    },
    send(body: unknown) {
      response.body = body;

      return response;
    },
    json(body: unknown) {
      response.body = body;

      return response;
    },
    cookie(name: string, value: string) {
      response.cookies[name] = value;

      return response;
    },
    clearCookie(name: string) {
      response.cleared.push(name);

      return response;
    },
    redirect(url: string) {
      response.redirectedTo = url;

      return response;
    },
  };

  return response;
};

describe('retour OIDC du CRM contre le faux Hub (VER-275)', () => {
  let hub: FakeHub;
  let controller: VeridianHubOidcController;
  let openSession: jest.Mock;
  let revokeSessionsOfHubUser: jest.Mock;
  let cache: Map<string, boolean>;
  let previousEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    previousEnv = { ...process.env };
    hub = await startFakeHub(CLIENT_ID);
    process.env.HUB_OIDC_ISSUER = hub.url;
    process.env.HUB_OIDC_CLIENT_ID = CLIENT_ID;
    process.env.HUB_OIDC_CLIENT_SECRET = 'secret-test';

    openSession = jest.fn(async () => ({ kind: 'redirect', url: `${SERVER}/auth/token?t=jeton` }));
    revokeSessionsOfHubUser = jest.fn(async () => 2);
    cache = new Map();

    const config = {
      get: (key: string) => (key === 'SERVER_URL' ? SERVER : key === 'APP_SECRET' ? 'secret-appli-test' : ''),
    };
    const cacheStorage = {
      consumeHubLogoutJti: async (jti: string) => {
        if (cache.has(jti)) {
          return false;
        }
        cache.set(jti, true);

        return true;
      },
    };

    controller = new VeridianHubOidcController(
      config as never,
      new VeridianHubOidcClientService(),
      { openSession } as never,
      { revokeSessionsOfHubUser, consumeHubLogoutJti: cacheStorage.consumeHubLogoutJti } as never,
      { poigneesAtSignIn: jest.fn(async () => []) } as never,
      { storeAtSignIn: jest.fn(async () => undefined) } as never,
    );
  });

  afterEach(async () => {
    process.env = previousEnv;
    await hub.close();
  });

  // Départ : renvoie la transaction (cookie signé) et le challenge/nonce que le Hub recevra.
  const depart = async (silencieux = '0') => {
    const response = makeResponse();

    await controller.start(`${SERVER}/objets`, silencieux, response as never);
    const url = new URL(response.redirectedTo as string);

    hub.expected.challenge = url.searchParams.get('code_challenge') ?? undefined;
    hub.expected.nonce = url.searchParams.get('nonce') ?? undefined;

    return { response, url, state: url.searchParams.get('state') ?? '', cookie: response.cookies[COOKIE_TX] };
  };

  const retour = (state: string, cookie: string | undefined, extra: Record<string, string> = {}, autresCookies = '') => {
    const response = makeResponse();
    // Le Hub annonce authorization_response_iss_parameter_supported : il renvoie iss, que la bibliothèque exige.
    const query = { code: 'code-ok', state, iss: hub.url, ...extra };
    const entete = `${COOKIE_TX}=${encodeURIComponent(cookie ?? '')}${autresCookies ? `; ${autresCookies}` : ''}`;

    return controller
      .return(query, { headers: { cookie: entete } } as never, response as never)
      .then(() => response);
  };

  // Carte du Hub qui mène droit au CRM (OIDC seul) : sans espace, un passage par le rebond du Hub, qui le crée. Jamais deux.
  describe('compte sans espace', () => {
    const HUB = 'https://hub.test.example';

    beforeEach(() => {
      process.env.HUB_URL = `${HUB}/`;
      openSession.mockResolvedValue({ kind: 'no_space' });
    });

    it('première fois : renvoyé au rebond du Hub, qui crée l’espace', async () => {
      const { state, cookie } = await depart();
      const response = await retour(state, cookie);

      expect(response.redirectedTo).toBe(`${HUB}/login?next=${encodeURIComponent(`${SERVER}/`)}`);
      expect(response.cookies.veridian_hub_oidc_sans_espace).toBe('1');
    });

    it('déjà passé par le Hub : page « Aucun espace » avec un retour au Hub, pas de boucle', async () => {
      const { state, cookie } = await depart();
      const response = await retour(state, cookie, {}, 'veridian_hub_oidc_sans_espace=1');

      expect(response.statusCode).toBe(404);
      expect(response.redirectedTo).toBeUndefined();
      expect(String(response.body)).toContain(`${HUB}/dashboard`);
      expect(response.cleared).toContain('veridian_hub_oidc_sans_espace');
    });

    it('CRM réservé aux offres payantes, déjà passé par le Hub : page des offres, pas un refus sec', async () => {
      process.env.VERIDIAN_CRM_ACCES_EXIGE = 'true';
      try {
        const { state, cookie } = await depart();
        const response = await retour(state, cookie, {}, 'veridian_hub_oidc_sans_espace=1');

        expect(response.statusCode).toBe(403);
        expect(String(response.body)).toContain('Veridian Team');
        expect(String(response.body)).toContain(`${HUB}/dashboard/billing`);
        expect(response.redirectedTo).toBeUndefined();
      } finally {
        delete process.env.VERIDIAN_CRM_ACCES_EXIGE;
      }
    });

    it('adresse non prouvée : aucun passage par le Hub', async () => {
      const { state, cookie } = await depart();

      hub.idClaims = { email_verified: false };
      const response = await retour(state, cookie);

      expect(response.statusCode).toBe(404);
      expect(response.redirectedTo).toBeUndefined();
    });

    it('espace créé au retour : le cookie de passage est retiré', async () => {
      openSession.mockResolvedValue({ kind: 'redirect', url: `${SERVER}/auth/token?t=jeton` });
      const { state, cookie } = await depart();
      const response = await retour(state, cookie, {}, 'veridian_hub_oidc_sans_espace=1');

      expect(response.redirectedTo).toBe(`${SERVER}/auth/token?t=jeton`);
      expect(response.cleared).toContain('veridian_hub_oidc_sans_espace');
    });
  });

  it('départ : prompt=none seulement pour la connexion silencieuse', async () => {
    const silencieux = await depart('1');
    const interactif = await depart('0');

    expect(silencieux.url.searchParams.get('prompt')).toBe('none');
    expect(interactif.url.searchParams.get('prompt')).toBeNull();
    expect(silencieux.url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(silencieux.cookie).toBeDefined();
  });

  it('connexion valide : session ouverte, id_token gardé pour la déconnexion', async () => {
    const { state, cookie } = await depart();
    const response = await retour(state, cookie);

    expect(response.redirectedTo).toBe(`${SERVER}/auth/token?t=jeton`);
    expect(openSession).toHaveBeenCalledWith(expect.objectContaining({ email: 'compte-test@example.com', emailProven: true }));
    expect(response.cookies.veridian_hub_oidc_idt).toBeDefined();
    expect(hub.tokenCalls).toBe(1);
  });

  it('organisation sans role (simple membre, Hub ab211c7) : session ouverte, aucun rôle inventé', async () => {
    const { state, cookie } = await depart();

    hub.idClaims = { veridian_orgs: [{ id: 'org-membre' }, { id: 'org-admin', role: 'admin' }] };
    const response = await retour(state, cookie);

    expect(response.statusCode).toBe(200);
    expect(response.redirectedTo).toBe(`${SERVER}/auth/token?t=jeton`);
    expect(openSession).toHaveBeenCalledTimes(1);
    const appel = (openSession.mock.calls[0] as unknown[])[0] as Record<string, unknown>;

    expect(appel.orgsCount).toBe(2);
    expect(Object.keys(appel).some((cle) => /role/i.test(cle))).toBe(false);
  });

  it('state faux : refus local, aucun échange de code', async () => {
    const { cookie } = await depart();
    const response = await retour('autre-state', cookie);

    expect(response.statusCode).toBe(400);
    expect(hub.tokenCalls).toBe(0);
    expect(openSession).not.toHaveBeenCalled();
  });

  it('transaction absente ou expirée : refus local', async () => {
    const response = await retour('x', undefined);

    expect(response.statusCode).toBe(400);
    expect(hub.tokenCalls).toBe(0);
  });

  it('nonce faux dans l’id_token : refusé par la bibliothèque, aucune session', async () => {
    const { state, cookie } = await depart();

    hub.idClaims = { nonce: 'nonce-d-un-autre-flux' };
    const response = await retour(state, cookie);

    expect(response.redirectedTo).toBeUndefined();
    expect(response.statusCode).toBe(400);
    expect(openSession).not.toHaveBeenCalled();
  });

  it('nonce absent de l’id_token : refusé', async () => {
    const { state, cookie } = await depart();

    hub.idClaims = { nonce: undefined };
    const response = await retour(state, cookie);

    expect(response.statusCode).toBe(400);
    expect(openSession).not.toHaveBeenCalled();
  });

  it('id_token mal signé : refusé', async () => {
    await hub.close();
    hub = await startFakeHub(CLIENT_ID, makeEcKey('hub-test'));
    process.env.HUB_OIDC_ISSUER = hub.url;
    const { state, cookie } = await depart();
    const response = await retour(state, cookie);

    expect(response.statusCode).toBe(400);
    expect(openSession).not.toHaveBeenCalled();
  });

  it('audience fausse : refusée', async () => {
    const { state, cookie } = await depart();

    hub.idClaims = { aud: 'un-autre-client' };
    const response = await retour(state, cookie);

    expect(response.statusCode).toBe(400);
    expect(openSession).not.toHaveBeenCalled();
  });

  it('id_token expiré : refusé', async () => {
    const { state, cookie } = await depart();

    hub.idClaims = { exp: Math.floor(Date.now() / 1000) - 30 };
    const response = await retour(state, cookie);

    expect(response.statusCode).toBe(400);
    expect(openSession).not.toHaveBeenCalled();
  });

  it('émetteur faux : refusé', async () => {
    const { state, cookie } = await depart();

    hub.idClaims = { iss: 'https://evil.example/oidc' };
    const response = await retour(state, cookie);

    expect(response.statusCode).toBe(400);
    expect(openSession).not.toHaveBeenCalled();
  });

  it('PKCE : un vérifieur qui ne correspond pas au challenge est refusé', async () => {
    const { state, cookie } = await depart();

    hub.expected.challenge = 'challenge-d-un-autre-flux';
    const response = await retour(state, cookie);

    expect(response.statusCode).toBe(400);
    expect(openSession).not.toHaveBeenCalled();
  });

  it('login_required : page locale, un bouton, pas de session ni d’échange', async () => {
    const { state, cookie } = await depart('1');
    const response = await retour(state, cookie, { error: 'login_required' });

    expect(response.statusCode).toBe(200);
    expect(String(response.body)).toContain('/auth/hub/connexion');
    expect(response.redirectedTo).toBeUndefined();
    expect(hub.tokenCalls).toBe(0);
  });

  it('interaction_required : connexion interactive, sans boucle silencieuse', async () => {
    const { state, cookie } = await depart('1');
    const response = await retour(state, cookie, { error: 'interaction_required' });

    expect(response.redirectedTo).toMatch(/^\/auth\/hub\/connexion\?next=/);
    expect(response.redirectedTo).not.toContain('silencieux');
  });

  it('déconnexion back-channel : sessions révoquées, puis rejeu refusé', async () => {
    const token = signJws(hub.key, {
      iss: hub.url,
      aud: CLIENT_ID,
      iat: Math.floor(Date.now() / 1000),
      jti: 'jeton-unique',
      sub: '11111111-2222-4333-8444-555555555555',
      events: { [HUB_OIDC_LOGOUT_EVENT]: {} },
    });
    const premier = makeResponse();
    const rejeu = makeResponse();

    await controller.backchannel({ logout_token: token }, premier as never);
    await controller.backchannel({ logout_token: token }, rejeu as never);

    expect(premier.statusCode).toBe(200);
    expect(revokeSessionsOfHubUser).toHaveBeenCalledTimes(1);
    expect(revokeSessionsOfHubUser).toHaveBeenCalledWith('11111111-2222-4333-8444-555555555555');
    expect(rejeu.statusCode).toBe(400);
    expect(revokeSessionsOfHubUser).toHaveBeenCalledTimes(1);
  });

  it('déconnexion back-channel : logout_token mal signé ou sid seul refusés, rien révoqué', async () => {
    const autre = makeEcKey('hub-test');
    const base = { iss: hub.url, aud: CLIENT_ID, iat: Math.floor(Date.now() / 1000), events: { [HUB_OIDC_LOGOUT_EVENT]: {} } };
    const mauvaise = makeResponse();
    const sidSeul = makeResponse();

    await controller.backchannel({ logout_token: signJws(autre, { ...base, jti: 'a', sub: 'x' }) }, mauvaise as never);
    await controller.backchannel({ logout_token: signJws(hub.key, { ...base, jti: 'b', sid: 'session-1' }) }, sidSeul as never);

    expect(mauvaise.statusCode).toBe(400);
    expect(sidSeul.statusCode).toBe(400);
    expect(revokeSessionsOfHubUser).not.toHaveBeenCalled();
  });
});
