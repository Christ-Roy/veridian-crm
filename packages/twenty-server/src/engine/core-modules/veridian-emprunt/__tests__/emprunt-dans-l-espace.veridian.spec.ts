jest.mock('src/engine/permissions/permissions.service', () => ({
  PermissionsService: class {},
}));
jest.mock(
  'src/engine/core-modules/twenty-config/twenty-config.service',
  () => ({ TwentyConfigService: class {} }),
);

import { ImpersonationAuthorizationService } from 'src/engine/core-modules/impersonation/services/impersonation-authorization.service';

// Parente, 01/01/2027 : personne ne prend la place d'un collègue dans un espace, même un Admin qui s'en redonne le droit.
const membre = (id: string, espace: string, user: Record<string, unknown> = {}) =>
  ({
    id,
    user: { id, canImpersonate: false, canAccessFullAdminPanel: false, ...user },
    workspace: { id: espace, allowImpersonation: true },
    twoFactorAuthenticationMethods: [],
  }) as never;

const monter = () => {
  const droit = jest.fn(async () => true);

  return {
    droit,
    service: new ImpersonationAuthorizationService(
      { userHasWorkspaceSettingPermission: droit } as never,
      { get: () => 'production' } as never,
    ),
  };
};

describe('emprunt d identité dans un même espace (Veridian)', () => {
  it.each([
    ['un Admin dont le rôle porte IMPERSONATE', {}],
    [
      'un administrateur d instance',
      { canImpersonate: true, canAccessFullAdminPanel: true },
    ],
  ])('%s est refusé', async (_, user) => {
    const { service } = monter();

    expect(
      await service.checkImpersonationAuthorization(
        membre('admin', 'ws', user),
        membre('collegue', 'ws'),
      ),
    ).toEqual({
      allowed: false,
      level: 'workspace',
      reason: 'WORKSPACE_LEVEL_NOT_ALLOWED',
    });
  });

  it('le rôle n est même pas consulté : le redonner ne rouvre rien', async () => {
    const { service, droit } = monter();

    await service.checkImpersonationAuthorization(
      membre('admin', 'ws'),
      membre('collegue', 'ws'),
    );
    expect(droit).not.toHaveBeenCalled();
  });

  it('entre deux espaces, les règles natives restent celles de l instance', async () => {
    expect(
      await monter().service.checkImpersonationAuthorization(
        membre('admin', 'ws'),
        membre('ailleurs', 'autre'),
      ),
    ).toMatchObject({ allowed: false, reason: 'SERVER_LEVEL_NOT_ALLOWED' });
  });
});
