import { PostgresAdvisoryLockService } from 'src/database/typeorm/postgres-advisory-lock.service';
import { VeridianHubSsoController } from 'src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller';
import { VeridianWorkspaceDeletionGuardService } from 'src/engine/core-modules/veridian-suppression/services/veridian-workspace-deletion-guard.service';
import { retryOnDeadlock } from 'src/engine/core-modules/veridian-suppression/utils/retry-on-deadlock.util';
import {
  getWorkspaceMetadataLockName,
  tryShareWorkspaceMetadataLockInTransaction,
  withSharedWorkspaceMetadataLock,
} from 'src/engine/core-modules/veridian-suppression/utils/workspace-metadata-lock.util';
import { WorkspaceService } from 'src/engine/core-modules/workspace/services/workspace.service';
import {
  WorkspaceException,
  WorkspaceExceptionCode,
} from 'src/engine/core-modules/workspace/workspace.exception';
import { DeferredWorkspaceMigrationActionRunnerService } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/services/deferred-workspace-migration-action-runner.service';
import { WorkspaceMigrationRunnerService } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/services/workspace-migration-runner.service';

const WORKSPACE_ID = '20202020-0000-4000-8000-000000000001';

// Fausse base : trois réponses réglables, et la liste ordonnée de ce qui lui est demandé.
const buildDatabase = ({
  lockFree = true,
  workspaceExists = true,
  deletionWaiting = false,
} = {}) => {
  const state = { lockFree, workspaceExists, deletionWaiting };
  const asked: string[] = [];
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('pg_try_advisory')) {
      asked.push('verrou');

      return [{ flag: state.lockFree }];
    }
    if (sql.includes('core.workspace')) {
      asked.push('espace');

      return [{ flag: state.workspaceExists }];
    }
    if (sql.includes('pg_locks')) {
      asked.push('attente');

      return [{ flag: state.deletionWaiting }];
    }
    if (sql.includes('pg_advisory_unlock')) {
      asked.push('rendu');
    }

    return [];
  });

  return { state, asked, query };
};

describe('verrou de structure d un espace', () => {
  it('prend le verrou avant de lire si l espace existe', async () => {
    const database = buildDatabase();

    expect(
      await tryShareWorkspaceMetadataLockInTransaction(database, WORKSPACE_ID),
    ).toBe(true);
    expect(database.asked).toEqual(['verrou', 'espace']);
  });

  it.each([
    ['une suppression tient ou attend le verrou', { lockFree: false }],
    ['l espace n existe plus', { workspaceExists: false }],
  ])('refuse quand %s', async (_, state) => {
    expect(
      await tryShareWorkspaceMetadataLockInTransaction(
        buildDatabase(state),
        WORKSPACE_ID,
      ),
    ).toBe(false);
  });

  it('rend le verrou de session même quand l action échoue', async () => {
    const database = buildDatabase();

    await expect(
      withSharedWorkspaceMetadataLock(database, WORKSPACE_ID, async () => {
        throw new Error('panne');
      }),
    ).rejects.toThrow('panne');
    expect(database.asked).toEqual(['verrou', 'espace', 'rendu']);
  });
});

describe('migration de structure', () => {
  const buildRunner = (database: ReturnType<typeof buildDatabase>) => {
    const queryRunner = {
      query: database.query,
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      isReleased: false,
      isTransactionActive: true,
    };
    const executeActionHandler = jest.fn(async () => ({
      partialOptimisticCache: {},
      metadataEvents: [],
      deferredActions: [],
    }));
    const runner = Object.assign(
      Object.create(WorkspaceMigrationRunnerService.prototype),
      new (WorkspaceMigrationRunnerService as unknown as new (
        ...args: unknown[]
      ) => object)(
        { getOrRecomputeManyOrAllFlatEntityMaps: async () => ({}) },
        { createQueryRunner: () => queryRunner, query: database.query },
        {
          executeActionHandler,
          executeActionRollbackHandler: jest.fn(),
        },
        { incrementMetadataVersion: jest.fn() },
        {
          getOrRecompute: async () => ({
            flatApplicationMaps: {
              idByUniversalIdentifier: { app: 'app-id' },
              byId: { 'app-id': { id: 'app-id' } },
            },
          }),
          invalidateAndRecompute: jest.fn(),
        },
        { recordHistogram: jest.fn() },
        {
          log: jest.fn(),
          error: jest.fn(),
          perf: jest.fn(),
          perfTime: jest.fn(),
          perfTimeEnd: jest.fn(),
        },
        { get: () => false },
        { persist: jest.fn(), dispatchAfterCommit: jest.fn() },
        { throwIfSchemaAffectingActionsAreInProgress: jest.fn() },
      ),
    ) as WorkspaceMigrationRunnerService;
    const run = (count: number) =>
      runner.run({
        workspaceId: WORKSPACE_ID,
        workspaceMigration: {
          applicationUniversalIdentifier: 'app',
          actions: Array.from({ length: count }, (_, index) => ({
            type: 'delete',
            metadataName: 'view',
            universalIdentifier: `vue-${index}`,
          })),
        } as never,
      });

    return { queryRunner, executeActionHandler, run };
  };

  it('ne touche à rien quand la suppression a commencé', async () => {
    const { queryRunner, executeActionHandler, run } = buildRunner(
      buildDatabase({ lockFree: false }),
    );

    await expect(run(2)).rejects.toMatchObject({
      code: 'WORKSPACE_BEING_DELETED',
    });
    expect(executeActionHandler).not.toHaveBeenCalled();
    expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
    expect(queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
  });

  it('s efface en cours de route quand une suppression attend', async () => {
    const database = buildDatabase();
    const { queryRunner, executeActionHandler, run } = buildRunner(database);
    let clock = 0;
    const now = jest
      .spyOn(performance, 'now')
      .mockImplementation(() => (clock += 200));

    executeActionHandler.mockImplementationOnce(async () => {
      database.state.deletionWaiting = true;

      return {
        partialOptimisticCache: {},
        metadataEvents: [],
        deferredActions: [],
      };
    });

    try {
      await expect(run(50)).rejects.toMatchObject({
        code: 'WORKSPACE_BEING_DELETED',
      });
    } finally {
      now.mockRestore();
    }
    expect(executeActionHandler.mock.calls.length).toBeLessThan(5);
    expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
  });

  it('va au bout quand personne ne supprime l espace', async () => {
    const { queryRunner, executeActionHandler, run } =
      buildRunner(buildDatabase());

    await run(3);
    expect(executeActionHandler).toHaveBeenCalledTimes(3);
    expect(queryRunner.commitTransaction).toHaveBeenCalledTimes(1);
  });
});

describe('actions différées', () => {
  it('s arrêtent sans échec quand l espace se supprime', async () => {
    const database = buildDatabase({ lockFree: false });
    const claimAndExecute = jest.fn();
    const service = Object.assign(
      Object.create(DeferredWorkspaceMigrationActionRunnerService.prototype),
      {
        logger: { log: jest.fn(), error: jest.fn() },
        deferredWorkspaceMigrationActionRepository: {
          find: async () => [{ id: 'action' }],
        },
        loadFlatEntityMaps: async () => ({}),
        createDeferredActionDataSource: async () => ({
          query: database.query,
          destroy: jest.fn(),
        }),
        claimAndExecute,
      },
    ) as DeferredWorkspaceMigrationActionRunnerService;

    await expect(
      service.runPendingActions(WORKSPACE_ID),
    ).resolves.toBeUndefined();
    expect(claimAndExecute).not.toHaveBeenCalled();
  });
});

describe('suppression d un espace', () => {
  const buildService = (lockObtained: boolean) => {
    const steps: string[] = [];
    const step = (name: string) => jest.fn(async () => void steps.push(name));
    const service = Object.assign(Object.create(WorkspaceService.prototype), {
      logger: { log: jest.fn(), warn: jest.fn() },
      workspaceRepository: {
        findOne: async () => ({ id: WORKSPACE_ID }),
        delete: step('espace'),
      },
      userWorkspaceRepository: { find: async () => [] },
      billingService: { isBillingEnabled: () => false },
      postgresAdvisoryLockService: {
        tryWithLock: async (
          _: string,
          callback: (session: unknown) => unknown,
        ) => ({
          acquired: true,
          value: await callback({
            waitForLock: async (name: string) => {
              steps.push(name);

              return lockObtained;
            },
          }),
        }),
      },
      deleteApplicationRuntimeResourcesBeforeHardDelete: step('fonctions'),
      deleteWorkspaceSyncableMetadataEntities: step('metadonnees'),
      workspaceSchemaService: { deleteWorkspaceDBSchema: step('schema') },
      workspaceCacheStorageService: { flush: jest.fn() },
      flatEntityMapsCacheService: { flushFlatEntityMaps: jest.fn() },
      deleteCascadeMessageQueueService: { add: jest.fn() },
      coreDataSource: { getRepository: () => ({ find: async () => [] }) },
      coreEntityCacheService: { invalidate: jest.fn() },
    }) as WorkspaceService;

    return { service, steps };
  };

  it('attend le verrou de structure avant de rien effacer', async () => {
    const { service, steps } = buildService(true);

    await service.deleteWorkspace(WORKSPACE_ID);
    expect(steps).toEqual([
      getWorkspaceMetadataLockName(WORKSPACE_ID),
      'fonctions',
      'metadonnees',
      'schema',
      'espace',
    ]);
  });

  it('n efface rien quand le verrou ne vient pas', async () => {
    const { service, steps } = buildService(false);

    await expect(service.deleteWorkspace(WORKSPACE_ID)).rejects.toMatchObject({
      code: WorkspaceExceptionCode.APPLICATION_UNINSTALL_IN_PROGRESS,
    });
    expect(steps).toEqual([getWorkspaceMetadataLockName(WORKSPACE_ID)]);
  });

  it('répond 409 au Hub, pas 500, quand l espace est occupé', async () => {
    const response = {
      setHeader: jest.fn().mockReturnThis(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const controller = Object.assign(
      Object.create(VeridianHubSsoController.prototype),
      {
        isAuthenticHubCall: async () => true,
        veridianHubSsoService: {
          deleteTenant: async () => {
            throw new WorkspaceException(
              'occupé',
              WorkspaceExceptionCode.APPLICATION_UNINSTALL_IN_PROGRESS,
            );
          },
        },
      },
    ) as VeridianHubSsoController;

    await controller.deleteTenant('tenant', {} as never, response as never);
    expect(response.status).toHaveBeenCalledWith(409);
  });
});

describe('attente du verrou par PostgreSQL', () => {
  const buildLockService = (codes: string[] = [], refusals = Infinity) => {
    const queries: string[] = [];
    let attempts = 0;
    const connection = {
      on: jest.fn(),
      removeListener: jest.fn(),
      query: jest.fn(async (sql: string, parameters?: string[]) => {
        queries.push(sql + (parameters ? ` ${parameters[0]}` : ''));
        if (sql.startsWith('SELECT pg_advisory_lock(') && codes.length > 0) {
          attempts += 1;

          if (attempts <= refusals) {
            throw Object.assign(new Error('refus'), {
              code: codes[(attempts - 1) % codes.length],
            });
          }
        }

        return { rows: [{ acquired: true, released: true }] };
      }),
    };
    const release = jest.fn();
    const service = new PostgresAdvisoryLockService({
      driver: { obtainMasterConnection: async () => [connection, release] },
    } as never);

    return { service, queries, release };
  };

  it('rend les deux verrous, sur la même connexion', async () => {
    const { service, queries, release } = buildLockService();

    await service.tryWithLock('premier', async (session) =>
      expect(await session.waitForLock('second', 8000)).toBe(true),
    );
    expect(queries.filter((sql) => sql.includes('pg_advisory_unlock'))).toEqual(
      [expect.stringContaining('second'), expect.stringContaining('premier')],
    );
    expect(queries).toContain('RESET lock_timeout');
    expect(release).toHaveBeenCalledWith();
  });

  it('dit non au bout du délai, sans perdre la connexion', async () => {
    const { service, queries, release } = buildLockService(['55P03']);

    await service.tryWithLock('premier', async (session) =>
      expect(await session.waitForLock('second', 8000)).toBe(false),
    );
    expect(
      queries.filter((sql) => sql.startsWith('SELECT pg_advisory_lock(')),
    ).toHaveLength(16);
    expect(
      queries.filter((sql) => sql.includes('pg_advisory_unlock')),
    ).toHaveLength(1);
    expect(release).toHaveBeenCalledWith();
  });

  // Production, 02/01/2027 : un index créé sous le verrou attend la fin de la requête qui attend ce verrou.
  it('attend par tranches, plus courtes que la détection d interblocage', async () => {
    const { service, queries } = buildLockService(['55P03', '40P01'], 4);

    await service.tryWithLock('premier', async (session) =>
      expect(await session.waitForLock('second', 8000)).toBe(true),
    );
    expect(
      queries.filter((sql) => sql.startsWith('SELECT pg_advisory_lock(')),
    ).toHaveLength(5);
    expect(
      Number(
        queries
          .find((sql) => sql.startsWith('SET lock_timeout = '))
          ?.split(' = ')[1],
      ),
    ).toBeLessThan(1000);
  });

  it('une vraie panne n est pas prise pour une attente', async () => {
    const { service, queries } = buildLockService(['57P01']);

    await expect(
      service.tryWithLock('premier', (session) =>
        session.waitForLock('second', 8000),
      ),
    ).rejects.toThrow('refus');
    expect(
      queries.filter((sql) => sql.startsWith('SELECT pg_advisory_lock(')),
    ).toHaveLength(1);
  });
});

describe('tâche d un espace', () => {
  const run = (
    database: ReturnType<typeof buildDatabase>,
    callback: () => Promise<unknown>,
  ) =>
    new VeridianWorkspaceDeletionGuardService(
      database as never,
    ).runUnlessBeingDeleted({
      workspaceId: WORKSPACE_ID,
      task: 'essai',
      callback,
    });

  it('ne démarre pas si l espace se supprime', async () => {
    const callback = jest.fn();

    await run(buildDatabase({ lockFree: false }), callback);
    expect(callback).not.toHaveBeenCalled();
  });

  it('s arrête sans échec si la suppression survient pendant elle', async () => {
    const database = buildDatabase();

    await expect(
      run(database, async () => {
        database.state.workspaceExists = false;
        throw new Error('espace parti');
      }),
    ).resolves.toBeUndefined();
  });

  it('laisse remonter l échec d un espace vivant', async () => {
    await expect(
      run(buildDatabase(), async () => {
        throw new Error('vraie panne');
      }),
    ).rejects.toThrow('vraie panne');
  });
});

describe('filet sur interblocage', () => {
  const failing = (code: string, failures: number) => {
    let calls = 0;

    return jest.fn(async () => {
      if (calls++ < failures) {
        throw Object.assign(new Error(code), { code });
      }

      return 'fait';
    });
  };

  it('rejoue un 40P01, trois essais au plus', async () => {
    expect(await retryOnDeadlock(failing('40P01', 2), jest.fn())).toBe('fait');
    await expect(
      retryOnDeadlock(failing('40P01', 3), jest.fn()),
    ).rejects.toThrow('40P01');
  });

  it('ne rejoue aucune autre erreur', async () => {
    const callback = failing('23503', 1);

    await expect(retryOnDeadlock(callback, jest.fn())).rejects.toThrow('23503');
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
