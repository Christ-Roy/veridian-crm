import { createHash, createHmac } from 'crypto';

import { VeridianHubSsoController } from 'src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller';

jest.mock(
  'src/engine/core-modules/application/application-install/services/application-lifecycle-job.service',
  () => ({ ApplicationLifecycleJobService: class ApplicationLifecycleJobService {} }),
);

jest.mock(
  'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-member-access.service',
  () => ({ VeridianHubMemberAccessService: class {} }),
);
jest.mock(
  'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-role.service',
  () => ({ VeridianHubRoleService: class VeridianHubRoleService {} }),
);
jest.mock('src/engine/core-modules/auth/services/sign-in-up.service', () => ({
  SignInUpService: class SignInUpService {},
}));
jest.mock('src/engine/core-modules/auth/token/services/login-token.service', () => ({
  LoginTokenService: class LoginTokenService {},
}));
jest.mock('src/engine/core-modules/domain/workspace-domains/services/workspace-domains.service', () => ({
  WorkspaceDomainsService: class WorkspaceDomainsService {},
}));
jest.mock('src/engine/core-modules/onboarding/onboarding.service', () => ({
  OnboardingService: class OnboardingService {},
}));
jest.mock('src/engine/core-modules/throttler/throttler.service', () => ({
  ThrottlerService: class ThrottlerService {},
}));
jest.mock('src/engine/core-modules/twenty-config/twenty-config.service', () => ({
  TwentyConfigService: class TwentyConfigService {},
}));
jest.mock('src/engine/core-modules/user-session/services/user-session.service', () => ({
  UserSessionService: class UserSessionService {},
}));
jest.mock('src/engine/core-modules/user-workspace/user-workspace.entity', () => ({
  UserWorkspaceEntity: class UserWorkspaceEntity {},
}));
jest.mock('src/engine/core-modules/user-workspace/user-workspace.service', () => ({
  UserWorkspaceService: class UserWorkspaceService {},
}));
jest.mock('src/engine/core-modules/user/services/user.service', () => ({
  UserService: class UserService {},
}));
jest.mock('src/engine/core-modules/user/user.entity', () => ({
  UserEntity: class UserEntity {},
}));
jest.mock('src/engine/core-modules/workspace/services/workspace.service', () => ({
  WorkspaceService: class WorkspaceService {},
}));
jest.mock('src/engine/core-modules/workspace/workspace.entity', () => ({
  WorkspaceEntity: class WorkspaceEntity {},
}));
jest.mock('src/engine/core-modules/cache-storage/services/cache-storage.service', () => ({
  CacheStorageService: class CacheStorageService {},
}));
jest.mock('src/engine/core-modules/key-value-pair/key-value-pair.entity', () => ({
  KeyValuePairEntity: class KeyValuePairEntity {},
  KeyValuePairType: { USER_VARIABLE: 'USER_VARIABLE' },
}));
jest.mock('src/engine/core-entity-cache/services/core-entity-cache.service', () => ({
  CoreEntityCacheService: class CoreEntityCacheService {},
}));
jest.mock('src/engine/workspace-cache/services/workspace-cache.service', () => ({
  WorkspaceCacheService: class WorkspaceCacheService {},
}));
jest.mock('src/engine/twenty-orm/workspace-orm.manager', () => ({
  WorkspaceOrmManager: class WorkspaceOrmManager {},
}));
jest.mock('src/engine/twenty-orm/utils/build-system-auth-context.util', () => ({
  buildSystemAuthContext: () => ({}),
}));
jest.mock('src/engine/guards/no-permission.guard', () => ({
  NoPermissionGuard: class NoPermissionGuard {},
}));
jest.mock('src/engine/guards/public-endpoint.guard', () => ({
  PublicEndpointGuard: class PublicEndpointGuard {},
}));
// Seule la signature du Hub émet un lien (CONTRAT-HUB §6bis.8.3, faille trouvée chez Mail le 12/12) : une session
// d'administrateur LOCAL du CRM ou une clé API admin d'un espace, même avec un `emprunt` valide, est refusée sans lien.
// Témoin : la même requête signée par le Hub passe, sinon la spec refuserait tout et ne prouverait rien.
const SECRET = 'secret-de-test';
const ROUTE = '/api/sso/issue-magic-link';
const HUB_USER = '11111111-2222-4333-8444-555555555555';

const corpsAvecEmprunt = () =>
  Buffer.from(
    JSON.stringify({
      hub_user_id: HUB_USER,
      email: 'exemple@veridian.site',
      emprunt: { id: 'journal-1', par: 'cle:ADMIN_SECRET', expire_le: new Date(Date.now() + 30 * 60 * 1000).toISOString() },
    }),
  );

const signerV2 = (corps: Buffer) => {
  const ts = String(Date.now());
  const canon = [ts, 'POST', ROUTE, '', createHash('sha256').update(corps).digest('hex')].join('\n');

  return { ts, signature: createHmac('sha256', SECRET).update(canon).digest('hex') };
};

// Forme d'une clé API Twenty (JWT HS256, type API_KEY) : jamais signée par le Hub.
const cleApiAdmin = () => {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'workspace-1', type: 'API_KEY', workspaceId: 'workspace-1', jti: 'cle-1' })}.signature`;
};

const fauxResponse = () => {
  const response = {
    statut: 0,
    corps: undefined as unknown,
    status(code: number) {
      response.statut = code;

      return response;
    },
    json(corps: unknown) {
      response.corps = corps;

      return response;
    },
  };

  return response;
};

type Route = { issueMagicLink: (request: never, response: never) => Promise<unknown> };

const monter = () => {
  const vues = new Set<string>();
  const sso = {
    issueMagicLinkUrl: jest.fn(async () => 'https://crm.test/auth/token?t=jeton'),
    consumeHubSignature: async (signature: string) => {
      if (vues.has(signature)) {
        return false;
      }
      vues.add(signature);

      return true;
    },
    marquerEmprunt: jest.fn(async () => undefined),
  };
  const controleur = new VeridianHubSsoController(
    sso as never,
    {} as never,
    { applyRolesAtSignIn: jest.fn(async () => undefined) } as never,
    {} as never,
    {} as never,
    { storeAtSignIn: jest.fn(async () => undefined) } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  ) as unknown as Route;

  const appeler = async (headers: Record<string, string>, corps = corpsAvecEmprunt()) => {
    const response = fauxResponse();

    await controleur.issueMagicLink(
      { headers, method: 'POST', originalUrl: ROUTE, rawBody: corps, body: JSON.parse(corps.toString()) } as never,
      response as never,
    );

    return response;
  };

  return { appeler, sso };
};

describe('Veridian : issue-magic-link n’émet de lien que sur la signature du Hub, jamais pour un admin local', () => {
  const avant = { secret: process.env.HUB_API_SECRET, service: process.env.HUB_SERVICE_ENABLED, v2: process.env.VERIDIAN_HMAC_REQUIRE_V2 };

  beforeEach(() => {
    process.env.HUB_API_SECRET = SECRET;
    process.env.HUB_SERVICE_ENABLED = 'true';
    process.env.VERIDIAN_HMAC_REQUIRE_V2 = 'true';
  });

  afterAll(() => {
    for (const [cle, valeur] of [['HUB_API_SECRET', avant.secret], ['HUB_SERVICE_ENABLED', avant.service], ['VERIDIAN_HMAC_REQUIRE_V2', avant.v2]] as const) {
      if (valeur === undefined) {
        delete process.env[cle];
      } else {
        process.env[cle] = valeur;
      }
    }
  });

  it('témoin : la même requête signée v2 par le Hub émet le lien', async () => {
    const { appeler, sso } = monter();
    const corps = corpsAvecEmprunt();
    const { ts, signature } = signerV2(corps);
    const response = await appeler(
      { 'x-veridian-timestamp': ts, 'x-veridian-hub-signature': signature, 'x-veridian-sig-version': '2' },
      corps,
    );

    expect(response.statut).toBe(200);
    expect(sso.issueMagicLinkUrl).toHaveBeenCalledTimes(1);
  });

  it('session cookie d’un administrateur local, avec emprunt : refusée, aucun lien', async () => {
    const { appeler, sso } = monter();
    const response = await appeler({ cookie: '__Host-twenty-session=session-admin-locale' });

    expect([401, 403]).toContain(response.statut);
    expect(sso.issueMagicLinkUrl).not.toHaveBeenCalled();
  });

  it('clé API admin d’un espace (Bearer), avec emprunt : refusée, aucun lien', async () => {
    const { appeler, sso } = monter();
    const response = await appeler({ authorization: `Bearer ${cleApiAdmin()}` });

    expect([401, 403]).toContain(response.statut);
    expect(sso.issueMagicLinkUrl).not.toHaveBeenCalled();
  });

  it('cookie admin + clé API ensemble, avec emprunt : refusés, aucun lien', async () => {
    const { appeler, sso } = monter();
    const response = await appeler({
      cookie: '__Host-twenty-session=session-admin-locale',
      authorization: `Bearer ${cleApiAdmin()}`,
    });

    expect([401, 403]).toContain(response.statut);
    expect(sso.issueMagicLinkUrl).not.toHaveBeenCalled();
  });
});
