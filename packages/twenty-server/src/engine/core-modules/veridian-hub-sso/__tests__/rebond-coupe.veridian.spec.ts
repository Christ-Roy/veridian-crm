import { VeridianHubSsoController } from 'src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller';
import { parseHubEmprunt } from 'src/engine/core-modules/veridian-hub-sso/utils/parse-hub-emprunt.util';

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
// CONTRAT-HUB §6bis.8.3 (12/12) : une fois le CRM passé en OIDC, issue-magic-link ne sert plus que l'emprunt.
// Ordinaire : 410 rebond_coupe. Emprunt lisible et futur : lien émis, ni rôle ni délégation touchés. Expiré : 400.
const HUB_USER = '11111111-2222-4333-8444-555555555555';
const futur = () => new Date(Date.now() + 30 * 60 * 1000).toISOString();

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
  const sso = { issueMagicLinkUrl: jest.fn(async () => 'https://crm.test/auth/token?t=jeton') };
  const roles = { applyRolesAtSignIn: jest.fn(async () => undefined) };
  const grants = { storeAtSignIn: jest.fn(async () => undefined) };
  const controleur = new VeridianHubSsoController(
    sso as never,
    {} as never,
    roles as never,
    {} as never,
    {} as never,
    grants as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  jest
    .spyOn(controleur as unknown as { isAuthenticHubCall: () => Promise<boolean> }, 'isAuthenticHubCall')
    .mockResolvedValue(true);

  const appeler = async (corps: Record<string, unknown>) => {
    const response = fauxResponse();

    await (controleur as unknown as Route).issueMagicLink(
      { body: { hub_user_id: HUB_USER, email: 'client@example.com', ...corps } } as never,
      response as never,
    );

    return response;
  };

  return { appeler, sso, roles, grants };
};

describe('Veridian : rebond coupé après la bascule OIDC, emprunt gardé (§6bis.8.3)', () => {
  const avant = process.env.VERIDIAN_REBOND_COUPE;

  afterEach(() => {
    if (avant === undefined) {
      delete process.env.VERIDIAN_REBOND_COUPE;
    } else {
      process.env.VERIDIAN_REBOND_COUPE = avant;
    }
  });

  it('drapeau éteint : entrée ordinaire servie comme avant (témoin)', async () => {
    delete process.env.VERIDIAN_REBOND_COUPE;
    const { appeler, roles, grants } = monter();
    const response = await appeler({});

    expect(response.statut).toBe(200);
    expect(roles.applyRolesAtSignIn).toHaveBeenCalledTimes(1);
    expect(grants.storeAtSignIn).toHaveBeenCalledTimes(1);
  });

  it('rebond coupé : entrée ordinaire refusée en 410, aucun lien émis', async () => {
    process.env.VERIDIAN_REBOND_COUPE = 'true';
    const { appeler, sso, roles } = monter();
    const response = await appeler({});

    expect(response.statut).toBe(410);
    expect(response.corps).toEqual({ error: 'rebond_coupe' });
    expect(sso.issueMagicLinkUrl).not.toHaveBeenCalled();
    expect(roles.applyRolesAtSignIn).not.toHaveBeenCalled();
  });

  it('rebond coupé : emprunt valide entré, sans toucher rôle ni délégation', async () => {
    process.env.VERIDIAN_REBOND_COUPE = 'true';
    const { appeler, sso, roles, grants } = monter();
    const response = await appeler({ emprunt: { id: 'journal-1', par: 'cle:ADMIN_SECRET', expire_le: futur() } });

    expect(response.statut).toBe(200);
    // VER-263 : une entrée par emprunt annonce la trace (CONTRAT-HUB §6bis.8.3, emprunt_journalise).
    expect(response.corps).toEqual({
      magic_link_url: 'https://crm.test/auth/token?t=jeton',
      emprunt_journalise: true,
    });
    expect(sso.issueMagicLinkUrl).toHaveBeenCalledTimes(1);
    expect(roles.applyRolesAtSignIn).not.toHaveBeenCalled();
    expect(grants.storeAtSignIn).not.toHaveBeenCalled();
  });

  it('emprunt expiré ou illisible : 400 emprunt_expire, drapeau ou pas', async () => {
    for (const drapeau of ['true', undefined]) {
      if (drapeau) {
        process.env.VERIDIAN_REBOND_COUPE = drapeau;
      } else {
        delete process.env.VERIDIAN_REBOND_COUPE;
      }

      for (const emprunt of [
        { id: 'j', par: 'p', expire_le: new Date(Date.now() - 1000).toISOString() },
        { id: 'j', par: 'p', expire_le: 'pas une date' },
        { par: 'p', expire_le: futur() },
        'texte',
      ]) {
        const { appeler, sso } = monter();
        const response = await appeler({ emprunt });

        expect(response.statut).toBe(400);
        expect(response.corps).toEqual({ error: 'emprunt_expire' });
        expect(sso.issueMagicLinkUrl).not.toHaveBeenCalled();
      }
    }
  });

  it('parseHubEmprunt : absent, valide, invalide', () => {
    const maintenant = new Date('2026-12-12T10:00:00Z');

    expect(parseHubEmprunt(undefined, maintenant)).toBe('absent');
    expect(parseHubEmprunt(null, maintenant)).toBe('absent');
    expect(parseHubEmprunt({ id: 'a', par: 'b', expire_le: '2026-12-12T11:00:00Z' }, maintenant)).toEqual({
      id: 'a',
      par: 'b',
      expireLe: new Date('2026-12-12T11:00:00Z'),
    });
    expect(parseHubEmprunt({ id: 'a', par: 'b', expire_le: '2026-12-12T09:00:00Z' }, maintenant)).toBe('invalide');
    expect(parseHubEmprunt(42, maintenant)).toBe('invalide');
  });
});
