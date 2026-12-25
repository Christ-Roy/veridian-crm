import { VeridianHubSsoService } from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-sso.service';
import { localeDuHub } from 'src/engine/core-modules/veridian-hub-sso/utils/locale-du-hub.util';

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
jest.mock('src/engine/core-modules/feature-flag/services/feature-flag.service', () => ({
  FeatureFlagService: class FeatureFlagService {},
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
jest.mock(
  'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-organisation.service',
  () => ({ VeridianHubOrganisationService: class {} }),
);
jest.mock(
  'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-suspension.service',
  () => ({ VeridianHubSuspensionService: class {} }),
);

// Langue du Hub (contrat du Hub, 25/12/2026) : le Hub en est la source, « fr » par défaut, forme régionale admise.
const JEAN = '11111111-1111-4111-8111-111111111111';
const NEUF = '22222222-2222-4222-8222-222222222222';

const monter = ({ localeCompte = 'fr-FR', localeEspace = 'fr-FR' } = {}) => {
  const fil: string[] = [];
  const compte = { id: 'jean', email: 'jean@exemple.invalid', disabled: false, locale: localeCompte };
  let charge: { newUserWithPicture?: { locale?: string } } | undefined;
  const service = new (VeridianHubSsoService as never as new (
    ...args: unknown[]
  ) => VeridianHubSsoService)(
    {
      findOne: jest.fn(async ({ where }: { where: { id?: string; email?: string } }) =>
        where.id === 'jean' ? compte : null,
      ),
      update: jest.fn(async (id: string, champs: object) => {
        fil.push(`compte ${id} ${JSON.stringify(champs)}`);
      }),
    },
    {
      find: jest.fn(async () => [{ id: 'uw-jean', workspaceId: 'ws', locale: localeEspace }]),
      query: jest.fn(async () => []),
    },
    {
      findOne: jest.fn(async () => ({ id: 'ws', activationStatus: 'ACTIVE' })),
    },
    {
      findOne: jest.fn(async ({ where }: { where: { key?: string } }) =>
        where.key === `veridian.hub_user:${JEAN}` ? { userId: 'jean' } : null,
      ),
      save: jest.fn(),
    },
    {},
    { generateLoginToken: jest.fn(async () => ({ token: 'jeton' })) },
    {},
    { tokenBucketThrottleOrThrow: jest.fn() },
    { get: () => 'https://crm.staging.veridian.site' },
    {
      signInUpOnExistingWorkspace: jest.fn(async ({ userData }: never) => {
        const { type, existingUser, newUserWithPicture } = userData as {
          type: string;
          existingUser?: { id: string };
          newUserWithPicture?: { locale?: string };
        };

        charge = { newUserWithPicture };

        return existingUser ?? { id: `cree-${type}`, email: 'neuf@exemple.invalid' };
      }),
    },
    {},
    {
      setOnboardingConnectAccountPending: jest.fn(),
      setOnboardingInviteTeamPending: jest.fn(),
      setOnboardingCreateProfilePending: jest.fn(),
      setOnboardingBookCallPending: jest.fn(),
    },
    {},
    {
      updateUserWorkspaceLocaleForUserWorkspace: jest.fn(async ({ locale, userWorkspaceId }: never) => {
        fil.push(`appartenance ${userWorkspaceId} ${locale}`);
      }),
      checkUserWorkspaceExists: jest.fn(async () => false),
    },
    { invalidate: jest.fn() },
    {
      executeInWorkspaceContext: jest.fn(async (fn: () => unknown) => fn()),
      getRepositoryWithoutPermissionChecks: () => ({
        update: jest.fn(async ({ userId }: never, champs: object) => {
          fil.push(`fiche ${userId} ${JSON.stringify(champs)}`);
        }),
        restore: jest.fn(),
      }),
    },
    {},
    {
      invalidateAndRecompute: jest.fn(async (id: string, cles: string[]) => {
        fil.push(`cache ${id} ${cles.join(',')}`);
      }),
    },
    { forgetRole: jest.fn() },
    {},
    {},
    {},
    {},
  );

  return { service, fil, charge: () => charge };
};

describe('localeDuHub', () => {
  it.each([
    ['fr', 'fr-FR'],
    ['FR-fr', 'fr-FR'],
    ['fr_CA', 'fr-FR'],
    ['en', 'en'],
    ['en-US', 'en'],
    ['de', 'de-DE'],
    [' it ', 'it-IT'],
  ])('%s donne %s', (valeur, attendu) => {
    expect(localeDuHub(valeur)).toBe(attendu);
  });

  it.each([[undefined], [null], [42], [''], ['xx'], ['pseudo'], ['français']])(
    '%p ne donne rien',
    (valeur) => {
      expect(localeDuHub(valeur)).toBeUndefined();
    },
  );
});

describe('langue du Hub sur le compte, les appartenances et les membres', () => {
  it('la poussée du compte pose la langue partout quand elle change', async () => {
    const { service, fil } = monter();

    await expect(service.syncUser({ hubUserId: JEAN, locale: 'en' })).resolves.toBe('synced');
    expect(fil).toEqual([
      'compte jean {"locale":"en"}',
      'appartenance uw-jean en',
      'fiche jean {"locale":"en"}',
      'cache ws flatWorkspaceMemberMaps',
    ]);
  });

  it('la même langue n’écrit rien', async () => {
    const { service, fil } = monter();

    await service.syncUser({ hubUserId: JEAN, locale: 'fr-FR' });
    expect(fil).toEqual([]);
  });

  it('une appartenance en retard est rattrapée même si le compte est à jour', async () => {
    const { service, fil } = monter({ localeEspace: 'en' });

    await service.syncUser({ hubUserId: JEAN, locale: 'fr-FR' });
    expect(fil).toEqual(['appartenance uw-jean fr-FR', 'fiche jean {"locale":"fr-FR"}', 'cache ws flatWorkspaceMemberMaps']);
  });

  it('une poussée sans langue ne touche pas la langue', async () => {
    const { service, fil } = monter({ localeCompte: 'en', localeEspace: 'en' });

    await service.syncUser({ hubUserId: JEAN });
    expect(fil).toEqual([]);
  });

  it('la connexion porte la langue, sauf sous emprunt', async () => {
    const libre = monter();

    await libre.service.issueMagicLinkUrl(JEAN, 'jean@exemple.invalid', undefined, true, undefined, 'en');
    expect(libre.fil).toContain('compte jean {"locale":"en"}');

    const emprunt = monter();

    await emprunt.service.issueMagicLinkUrl(
      JEAN,
      'jean@exemple.invalid',
      undefined,
      true,
      { empruntId: 'e', par: 'admin', hubUserId: JEAN, expireLe: new Date().toISOString() } as never,
      'en',
    );
    expect(emprunt.fil).toEqual([]);
  });

  it('un compte neuf naît dans la langue du Hub, en français sans elle', async () => {
    const sans = monter();

    await sans.service.attachMember({ workspaceId: 'ws', hubUserId: NEUF, email: 'neuf@exemple.invalid', emailProven: true });
    expect(sans.charge()?.newUserWithPicture?.locale).toBe('fr-FR');

    const anglais = monter();

    await anglais.service.attachMember({
      workspaceId: 'ws',
      hubUserId: NEUF,
      email: 'neuf@exemple.invalid',
      emailProven: true,
      locale: 'en',
    });
    expect(anglais.charge()?.newUserWithPicture?.locale).toBe('en');
  });
});
