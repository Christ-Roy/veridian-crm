import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import { type FindOperator } from 'typeorm';

import { VeridianHubSsoController } from 'src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller';
import { VeridianRetraitService } from 'src/engine/core-modules/veridian-retrait/services/veridian-retrait.service';
import { readRetraitDemande } from 'src/engine/core-modules/veridian-retrait/veridian-retrait.constant';

const TENANT = 'tenant-a';
const DAY = 24 * 60 * 60 * 1000;

type Row = {
  id: string;
  key: string;
  workspaceId: string;
  value: Record<string, unknown>;
  updatedAt: number;
};

// Fausse table de liens : les mêmes requêtes que le service, sur un tableau.
const buildWorld = (
  status: WorkspaceActivationStatus = WorkspaceActivationStatus.ACTIVE,
) => {
  const workspaces = new Map([['espace-1', { activationStatus: status }]]);
  const rows: Row[] = [
    {
      id: 'lien-1',
      key: `veridian.hub_tenant:${TENANT}`,
      workspaceId: 'espace-1',
      value: { ownerEmail: 'x', plan: 'pro' },
      updatedAt: 1,
    },
  ];
  let clock = 1;
  const matches = (key: string | FindOperator<string>) => (row: Row) =>
    typeof key === 'string'
      ? row.key === key
      : row.key.startsWith(String(key.value).replace(/%$/, ''));
  const keyValuePairRepository = {
    findOne: async ({ where }: { where: { key: string } }) =>
      rows.find(matches(where.key)) ?? null,
    find: async ({ where }: { where: { key: FindOperator<string> } }) =>
      rows
        .filter(matches(where.key))
        .sort((left, right) => right.updatedAt - left.updatedAt),
    update: async (id: string, change: Partial<Row>) => {
      Object.assign(rows.find((row) => row.id === id)!, change, {
        updatedAt: ++clock,
      });
    },
    delete: async (id: string) => {
      rows.splice(
        rows.findIndex((row) => row.id === id),
        1,
      );
    },
  };
  const deleteWorkspace = jest.fn(async (id: string) => {
    workspaces.delete(id);
  });
  const retrait = new VeridianRetraitService(
    keyValuePairRepository as never,
    {
      findOne: async ({ where }: { where: { id: string } }) =>
        workspaces.get(where.id) ?? null,
      exists: async ({ where }: { where: { id: string } }) =>
        workspaces.has(where.id),
    } as never,
    { deleteWorkspace } as never,
  );
  const liveWorkspace = () =>
    rows.find((row) => row.key === `veridian.hub_tenant:${TENANT}`)
      ?.workspaceId;
  const suspension = {
    suspend: jest.fn(async () => {
      workspaces.get(liveWorkspace()!)!.activationStatus =
        WorkspaceActivationStatus.SUSPENDED;

      return { status: 'ok', at: '' };
    }),
    resume: jest.fn(async () => {
      workspaces.get(liveWorkspace()!)!.activationStatus =
        WorkspaceActivationStatus.ACTIVE;

      return { status: 'ok', at: '' };
    }),
  };
  const controller = Object.assign(
    Object.create(VeridianHubSsoController.prototype),
    {
      isAuthenticHubCall: async () => true,
      veridianRetraitService: retrait,
      veridianHubSuspensionService: suspension,
      veridianHubSsoService: {
        deleteTenant: async () => {
          const id = liveWorkspace();

          if (!id) {
            return false;
          }

          await deleteWorkspace(id);
          await keyValuePairRepository.delete(
            rows.find((row) => row.workspaceId === id)!.id,
          );

          return true;
        },
      },
    },
  ) as VeridianHubSsoController;
  const call = async (act: 'deleteTenant' | 'restoreTenant', body?: object) => {
    const answer = { code: 0, body: {} as Record<string, unknown> };
    const response = {
      setHeader: () => response,
      status: (code: number) => {
        answer.code = code;

        return response;
      },
      json: (content: Record<string, unknown>) => {
        answer.body = content;
      },
    };

    await controller[act](TENANT, { body } as never, response as never);

    return answer;
  };
  const reopen = () => {
    workspaces.set('espace-2', {
      activationStatus: WorkspaceActivationStatus.ACTIVE,
    });
    rows.push({
      id: 'lien-2',
      key: `veridian.hub_tenant:${TENANT}`,
      workspaceId: 'espace-2',
      value: {},
      updatedAt: ++clock,
    });
  };

  return {
    workspaces,
    rows,
    retrait,
    suspension,
    call,
    reopen,
    liveWorkspace,
    deleteWorkspace,
  };
};

const DIFFERE = {
  cause: 'espace_supprime',
  effacement: 'differe',
  hub_user_id: null,
};

describe('le signal du Hub', () => {
  it.each([undefined, null, {}])('corps vide (%p) : immédiat', (body) => {
    expect(readRetraitDemande(body)).toMatchObject({ effacement: 'immediat' });
  });

  it('effacement commande, la cause inconnue n empêche rien', () => {
    expect(
      readRetraitDemande({ effacement: 'differe', cause: 'autre' }),
    ).toMatchObject({ effacement: 'differe', cause: null });
  });

  it.each([{ effacement: 'plus tard' }, { cause: 'compte_efface' }, []])(
    'corps inattendu (%p) : refusé, rien n est effacé',
    async (body) => {
      const world = buildWorld();

      expect((await world.call('deleteTenant', body)).code).toBe(400);
      expect(world.workspaces.has('espace-1')).toBe(true);
      expect(world.suspension.suspend).not.toHaveBeenCalled();
    },
  );
});

describe('effacement immédiat', () => {
  it.each([undefined, { effacement: 'immediat', cause: 'compte_efface' }])(
    '%p : l espace part tout de suite',
    async (body) => {
      const world = buildWorld();

      expect(await world.call('deleteTenant', body)).toEqual({
        code: 200,
        body: { tenant_id: TENANT, deleted: true },
      });
      expect(world.workspaces.size).toBe(0);
      expect((await world.call('deleteTenant', body)).code).toBe(404);
    },
  );

  it('raccourcit un retrait déjà différé', async () => {
    const world = buildWorld();

    await world.call('deleteTenant', DIFFERE);
    expect(world.workspaces.size).toBe(1);
    expect(
      (await world.call('deleteTenant', { effacement: 'immediat' })).code,
    ).toBe(200);
    expect(world.workspaces.size).toBe(0);
    expect(world.rows).toHaveLength(0);
  });
});

describe('effacement différé', () => {
  it('coupe l espace, le masque et rend la date à partir de laquelle l effacer se discute', async () => {
    const world = buildWorld();
    const { code, body } = await world.call('deleteTenant', DIFFERE);

    expect(code).toBe(200);
    expect(
      Math.round(
        (new Date(body.purge_eligible_at as string).getTime() - Date.now()) /
          DAY,
      ),
    ).toBe(30);
    expect(world.workspaces.get('espace-1')?.activationStatus).toBe(
      WorkspaceActivationStatus.SUSPENDED,
    );
    expect(world.liveWorkspace()).toBeUndefined();
    expect(world.deleteWorkspace).not.toHaveBeenCalled();
  });

  it('rejoué, rend la même date', async () => {
    const world = buildWorld();
    const first = await world.call('deleteTenant', DIFFERE);

    expect(await world.call('deleteTenant', DIFFERE)).toEqual(first);
  });

  it('coupé en route, se finit au rejeu sans oublier l état d avant', async () => {
    const world = buildWorld();

    world.suspension.suspend.mockRejectedValueOnce(new Error('coupure'));
    await expect(world.call('deleteTenant', DIFFERE)).rejects.toThrow(
      'coupure',
    );
    world.workspaces.get('espace-1')!.activationStatus =
      WorkspaceActivationStatus.SUSPENDED;
    expect((await world.call('deleteTenant', DIFFERE)).code).toBe(200);
    expect((await world.call('restoreTenant')).body.status).toBe('active');
  });

  it('un espace encore en création n a rien à garder : il part', async () => {
    const world = buildWorld(WorkspaceActivationStatus.ONGOING_CREATION);

    expect((await world.call('deleteTenant', DIFFERE)).body).toEqual({
      tenant_id: TENANT,
      deleted: true,
    });
    expect(world.workspaces.size).toBe(0);
  });

  it('inconnu : 404', async () => {
    const world = buildWorld();

    world.rows.splice(0);
    expect((await world.call('deleteTenant', DIFFERE)).code).toBe(404);
  });
});

describe('revenir en arrière', () => {
  it.each([
    [WorkspaceActivationStatus.ACTIVE, 'active'],
    [WorkspaceActivationStatus.SUSPENDED, 'suspended'],
  ])('un espace %s revient dans cet état', async (before, rendered) => {
    const world = buildWorld(before);

    await world.call('deleteTenant', DIFFERE);
    expect(await world.call('restoreTenant')).toMatchObject({
      code: 200,
      body: { workspace_id: 'espace-1', status: rendered },
    });
    expect(world.workspaces.get('espace-1')?.activationStatus).toBe(before);
    expect(world.rows[0]).toMatchObject({
      key: `veridian.hub_tenant:${TENANT}`,
      value: { ownerEmail: 'x', plan: 'pro' },
    });
    expect(world.rows[0].value).not.toHaveProperty('retrait');
  });

  it('409 quand un nouvel espace a pris la place', async () => {
    const world = buildWorld();

    await world.call('deleteTenant', DIFFERE);
    world.reopen();
    expect(await world.call('restoreTenant')).toEqual({
      code: 409,
      body: { error: 'espace_remplace' },
    });
    expect(world.liveWorkspace()).toBe('espace-2');
  });

  it('404 quand rien n a été retiré', async () => {
    expect((await buildWorld().call('restoreTenant')).code).toBe(404);
  });
});

describe('après 30 jours', () => {
  it('l espace est toujours là et revient encore', async () => {
    const world = buildWorld();

    await world.call('deleteTenant', DIFFERE);
    world.rows[0].value.retrait = {
      ...(world.rows[0].value.retrait as object),
      purgeEligibleAt: new Date(Date.now() - 400 * DAY).toISOString(),
    };
    expect(world.deleteWorkspace).not.toHaveBeenCalled();
    expect((await world.call('restoreTenant')).code).toBe(200);
    expect(world.workspaces.get('espace-1')?.activationStatus).toBe(
      WorkspaceActivationStatus.ACTIVE,
    );
  });
});
