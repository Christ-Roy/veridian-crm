jest.mock('src/engine/core-modules/api-key/services/api-key.service', () => ({
  ApiKeyService: class {},
}));
jest.mock('src/engine/core-modules/application/application.service', () => ({
  ApplicationService: class {},
}));
jest.mock('src/engine/core-modules/cache-lock/cache-lock.service', () => ({
  CacheLockService: class {},
}));
jest.mock(
  'src/engine/core-modules/key-value-pair/key-value-pair.entity',
  () => ({
    KeyValuePairEntity: class {},
    KeyValuePairType: { USER_VARIABLE: 'USER_VARIABLE' },
  }),
);
jest.mock(
  'src/engine/core-modules/user-workspace/user-workspace.entity',
  () => ({ UserWorkspaceEntity: class {} }),
);
jest.mock('src/engine/metadata-modules/role/role.entity', () => ({
  RoleEntity: class {},
}));
jest.mock('src/engine/metadata-modules/role/role.service', () => ({
  RoleService: class {},
}));
jest.mock('src/engine/permissions/role-assignment/user-role.service', () => ({
  UserRoleService: class {},
}));

import {
  INTEGRATION_ROLE_UNIVERSAL_IDENTIFIER,
  MAX_ACTIVE_API_KEYS,
  VeridianHubApiKeyService,
} from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-api-key.service';

const ORG_A = '6ca82063-e443-45a7-bae6-27a3f11118c4';
const ORG_B = '7db93174-f554-46b8-8bf7-38b4f22229d5';
const ADMIN_A = '0b9f3c1e-7d2a-4c55-9f1e-2a6b8c4d5e6f';
const ADMIN_B = '1c8e2d0f-6e19-4b44-8e0a-1f5a7b3c4d5e';
const MEMBRE_A = '2d7f1e0a-5f08-4a33-9d09-0e4a6b2c3d4f';

type Cle = {
  id: string;
  name: string;
  workspaceId: string;
  roleId: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
};

type Auteur = { key: string; workspaceId: string; userId: string; value: unknown };

const monter = ({ roleExiste = false, auteurEnPanne = false } = {}) => {
  const cles: Cle[] = [];
  const auteurs: Auteur[] = [];
  const liens: Record<string, { workspaceId?: string; userId?: string }> = {
    [`veridian.hub_tenant:${ORG_A}`]: { workspaceId: 'ws-a' },
    [`veridian.hub_tenant:${ORG_B}`]: { workspaceId: 'ws-b' },
    [`veridian.hub_user:${ADMIN_A}`]: { userId: 'admin-a' },
    [`veridian.hub_user:${ADMIN_B}`]: { userId: 'admin-b' },
    [`veridian.hub_user:${MEMBRE_A}`]: { userId: 'membre-a' },
  };
  const etat = { suspendu: false };
  const appartenances = ['admin-a:ws-a', 'membre-a:ws-a', 'admin-b:ws-b'];
  const active = ({ revokedAt }: Cle) => revokedAt === null;
  const roleService = {
    createRole: jest.fn(async () => ({ id: 'role-integrations' })),
  };
  const service = new VeridianHubApiKeyService(
    {
      findOne: async ({ where }: { where: { key: string } }) =>
        liens[where.key] ?? null,
      find: async ({
        where,
      }: {
        where: { workspaceId: string; userId?: string };
      }) =>
        auteurs.filter(
          (a) =>
            a.workspaceId === where.workspaceId &&
            (where.userId === undefined || a.userId === where.userId),
        ),
      save: async (ligne: Auteur) => {
        if (auteurEnPanne) throw new Error('base coupée');
        auteurs.push(ligne);
      },
    } as never,
    {
      findOne: async ({
        where,
      }: {
        where: { userId: string; workspaceId: string };
      }) => {
        const id = `${where.userId}:${where.workspaceId}`;

        return appartenances.includes(id)
          ? {
              id,
              userId: where.userId,
              workspace: {
                activationStatus: etat.suspendu ? 'SUSPENDED' : 'ACTIVE',
              },
            }
          : null;
      },
    } as never,
    {
      findOne: async () => (roleExiste ? { id: 'role-deja-la' } : null),
    } as never,
    {
      create: async (donnees: Omit<Cle, 'id' | 'createdAt' | 'revokedAt'>) => {
        const cle = {
          ...donnees,
          id: `cle-${cles.length + 1}`,
          createdAt: new Date(),
          revokedAt: null,
        };

        cles.push(cle);

        return cle;
      },
      generateApiKeyToken: async (workspaceId: string, id: string) => ({
        token: `jeton:${workspaceId}:${id}`,
      }),
      findById: async (id: string, workspaceId: string) =>
        cles.find((c) => c.id === id && c.workspaceId === workspaceId) ?? null,
      findActiveByWorkspaceId: async (workspaceId: string) =>
        cles.filter((c) => c.workspaceId === workspaceId && active(c)),
      isActive: active,
      isRevoked: (c: Cle) => !active(c),
      revoke: async (id: string) => {
        const cle = cles.find((c) => c.id === id);

        if (cle) cle.revokedAt = new Date();
      },
    } as never,
    roleService as never,
    {
      getRolesByUserWorkspaces: async ({
        userWorkspaceIds: [id],
      }: {
        userWorkspaceIds: string[];
      }) =>
        new Map([[id, [{ canUpdateAllSettings: id.startsWith('admin') }]]]),
    } as never,
    {
      findWorkspaceTwentyStandardAndCustomApplicationOrThrow: async () => ({
        workspaceCustomFlatApplication: { universalIdentifier: 'app' },
      }),
    } as never,
    { withLock: (geste: () => unknown) => geste() } as never,
  );

  return { service, cles, roleService, etat };
};

const chezA = { hubTenantId: ORG_A, hubUserId: ADMIN_A };
const chezB = { hubTenantId: ORG_B, hubUserId: ADMIN_B };

describe('clés API du CRM créées depuis le Hub (VER-276)', () => {
  it('crée une clé de cet espace seul et ne rend sa valeur qu une fois', async () => {
    const { service, cles } = monter();
    const creee = await service.create({ ...chezA, name: 'Zapier' });

    expect(creee).toMatchObject({
      status: 201,
      key: { id: 'cle-1', name: 'Zapier' },
      token: 'jeton:ws-a:cle-1',
    });
    expect(cles[0].workspaceId).toBe('ws-a');
    expect(JSON.stringify(await service.list(chezA))).not.toContain('jeton');
  });

  it('donne un rôle sans réglages ni suppression définitive', async () => {
    const { service, cles, roleService } = monter();

    await service.create({ ...chezA, name: 'Zapier' });

    expect(cles[0].roleId).toBe('role-integrations');
    expect(roleService.createRole).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'ws-a',
        input: expect.objectContaining({
          universalIdentifier: INTEGRATION_ROLE_UNIVERSAL_IDENTIFIER,
          canUpdateAllSettings: false,
          canAccessAllTools: false,
          canDestroyAllObjectRecords: false,
          canBeAssignedToUsers: false,
          canBeAssignedToApiKeys: true,
        }),
      }),
    );
  });

  it('réutilise le rôle déjà posé', async () => {
    const { service, cles, roleService } = monter({ roleExiste: true });

    await service.create({ ...chezA, name: 'Zapier' });

    expect(cles[0].roleId).toBe('role-deja-la');
    expect(roleService.createRole).not.toHaveBeenCalled();
  });

  it('une organisation ne voit ni ne coupe la clé d une autre', async () => {
    const { service, cles } = monter();

    await service.create({ ...chezA, name: 'Zapier' });

    expect(await service.list(chezB)).toEqual({ status: 200, keys: [] });
    expect(await service.revoke({ ...chezB, apiKeyId: 'cle-1' })).toEqual({
      status: 404,
      error: 'key_not_found',
    });
    expect(cles[0].revokedAt).toBeNull();
  });

  it.each([
    ['un simple membre', { hubTenantId: ORG_A, hubUserId: MEMBRE_A }],
    ['l administrateur d une autre organisation', { ...chezA, hubUserId: ADMIN_B }],
    ['un inconnu', { ...chezA, hubUserId: ORG_B }],
  ])('refuse %s, partout', async (_nom, qui) => {
    const { service, cles } = monter();
    const refus = { status: 403, error: 'not_an_admin' };

    await service.create({ ...chezA, name: 'Zapier' });

    expect(await service.list(qui)).toEqual(refus);
    expect(await service.create({ ...qui, name: 'x' })).toEqual(refus);
    expect(await service.revoke({ ...qui, apiKeyId: 'cle-1' })).toEqual(refus);
    expect(cles).toHaveLength(1);
    expect(cles[0].revokedAt).toBeNull();
  });

  it('dit qui a créé chaque clé ; rien pour une clé née dans le CRM', async () => {
    const { service, cles } = monter();

    await service.create({ ...chezA, name: 'Zapier' });
    cles.push({ ...cles[0], id: 'cle-ecran' });

    expect(await service.list(chezA)).toMatchObject({
      keys: [
        { id: 'cle-1', created_by: ADMIN_A },
        { id: 'cle-ecran', created_by: null },
      ],
    });
  });

  it('sans auteur enregistré, la clé est coupée et sa valeur ne sort pas', async () => {
    const { service, cles } = monter({ auteurEnPanne: true });

    await expect(service.create({ ...chezA, name: 'Zapier' })).rejects.toThrow(
      'base coupée',
    );
    expect(cles[0].revokedAt).not.toBeNull();
  });

  it('qui part perd ses clés, dans cet espace seul, et pas celles des autres', async () => {
    const { service, cles } = monter();

    await service.create({ ...chezA, name: 'la sienne' });
    await service.create({ ...chezB, name: 'autre espace' });
    cles.push({ ...cles[0], id: 'cle-ecran' });
    await service.revokeAllOf('admin-b', 'ws-a');
    expect(cles.map(({ revokedAt }) => revokedAt)).toEqual([null, null, null]);

    await service.revokeAllOf('admin-a', 'ws-a');
    expect(cles.map(({ revokedAt }) => revokedAt !== null)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('une clé coupée sort de la liste, la recouper ne casse rien', async () => {
    const { service } = monter();

    await service.create({ ...chezA, name: 'Zapier' });

    expect(await service.revoke({ ...chezA, apiKeyId: 'cle-1' })).toEqual({
      status: 200,
    });
    expect(await service.revoke({ ...chezA, apiKeyId: 'cle-1' })).toEqual({
      status: 200,
    });
    expect(await service.list(chezA)).toEqual({ status: 200, keys: [] });
  });

  it('borne le nombre de clés actives', async () => {
    const { service } = monter();

    for (let i = 0; i < MAX_ACTIVE_API_KEYS; i++) {
      await service.create({ ...chezA, name: `cle ${i}` });
    }

    expect(await service.create({ ...chezA, name: 'de trop' })).toEqual({
      status: 409,
      error: 'too_many_keys',
    });
  });

  it('espace suspendu : aucune clé ne se crée, lister et couper restent possibles', async () => {
    const { service, cles, etat } = monter();

    await service.create({ ...chezA, name: 'avant' });
    etat.suspendu = true;

    expect(await service.create({ ...chezA, name: 'pendant' })).toEqual({
      status: 423,
      error: 'workspace_suspended',
    });
    expect(cles).toHaveLength(1);
    expect(await service.list(chezA)).toMatchObject({
      status: 200,
      keys: [{ name: 'avant' }],
    });
    expect(
      await service.revoke({ ...chezA, apiKeyId: cles[0].id }),
    ).toEqual({ status: 200 });
    expect(cles[0].revokedAt).not.toBeNull();
  });

  it('un espace inconnu est dit tel quel', async () => {
    expect(
      await monter().service.list({ hubTenantId: MEMBRE_A, hubUserId: ADMIN_A }),
    ).toEqual({ status: 404, error: 'tenant_not_found' });
  });
});
