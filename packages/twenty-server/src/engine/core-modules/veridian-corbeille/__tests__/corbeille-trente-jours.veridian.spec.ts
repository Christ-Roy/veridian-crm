import { CommonDestroyManyQueryRunnerService } from 'src/engine/api/common/common-query-runners/common-destroy-many-query-runner.service';
import { ApplicationRegistrationSourceType } from 'src/engine/core-modules/application/application-registration/enums/application-registration-source-type.enum';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { buildWorkspaceAuthContextFromRequest } from 'src/engine/core-modules/auth/utils/build-workspace-auth-context-from-request.util';
import {
  isAutomatedCaller,
  markRequestAsAutomated,
} from 'src/engine/core-modules/veridian-corbeille/utils/is-automated-caller.util';
import { VeridianHubRestAuthMiddleware } from 'src/engine/core-modules/veridian-hub-mcp/middlewares/veridian-hub-rest-auth.middleware';
import { TrashCleanupCronJob } from 'src/engine/trash-cleanup/crons/trash-cleanup.cron.job';
import { TrashCleanupService } from 'src/engine/trash-cleanup/services/trash-cleanup.service';

const workspace = { id: '20202020-0000-4000-8000-000000000001' };

const buildSessionRequest = () => ({
  workspace,
  userWorkspaceId: 'lien',
  workspaceMemberId: 'membre',
  workspaceMember: { id: 'membre' },
  user: { id: 'personne' },
  headers: {} as Record<string, string>,
});

const contextOf = (request: object) =>
  buildWorkspaceAuthContextFromRequest(request as never);

const application = (sourceType: ApplicationRegistrationSourceType) =>
  ({
    type: 'user',
    workspace,
    userSessionVariant: 'standard',
    application: { sourceType },
  }) as unknown as WorkspaceAuthContext;

describe('qui est un programme', () => {
  it('une personne devant son écran ne l est pas', () => {
    expect(isAutomatedCaller(contextOf(buildSessionRequest()))).toBe(false);
  });

  it('la même session, passée par le Hub ou par MCP, l est', () => {
    const request = buildSessionRequest();

    markRequestAsAutomated(request);
    expect(isAutomatedCaller(contextOf(request))).toBe(true);
  });

  it.each([
    ['une clé d API', { type: 'apiKey', workspace, apiKey: {} }, true],
    ['le système', { type: 'system', workspace }, false],
  ])('%s', (_, context, expected) => {
    expect(isAutomatedCaller(context as never)).toBe(expected);
  });

  it('un client OAuth l est, une app installée ne l est pas', () => {
    expect(
      isAutomatedCaller(
        application(ApplicationRegistrationSourceType.OAUTH_ONLY),
      ),
    ).toBe(true);
    expect(
      isAutomatedCaller(application(ApplicationRegistrationSourceType.TARBALL)),
    ).toBe(false);
  });

  it('un jeton du Hub marque la requête, un autre jeton non', async () => {
    const play = async (result: object) => {
      const request = buildSessionRequest();

      request.headers.authorization = 'Bearer jeton';
      await new VeridianHubRestAuthMiddleware({
        authenticateRest: async () => result,
      } as never).use(request as never, {} as never, jest.fn());

      return isAutomatedCaller(contextOf(request));
    };

    expect(await play({ kind: 'ok', accessToken: 'session' })).toBe(true);
    expect(await play({ kind: 'not_hub' })).toBe(false);
  });
});

describe('détruire une fiche', () => {
  const destroy = async (authContext: object) => {
    const runFilteredMutation = jest.fn(async () => []);
    const runner = Object.assign(
      Object.create(CommonDestroyManyQueryRunnerService.prototype),
      { runFilteredMutation },
    ) as CommonDestroyManyQueryRunnerService;

    await runner.run(
      {
        filter: { id: { in: ['fiche'] } },
        selectedFieldsResult: { select: {}, relations: undefined },
      } as never,
      {
        authContext,
        flatObjectMetadata: { fieldIds: [] },
        flatObjectMetadataMaps: {},
        flatFieldMetadataMaps: {
          byUniversalIdentifier: {},
          universalIdentifierById: {},
        },
      } as never,
    );

    return (runFilteredMutation.mock.calls as unknown[][])[0][0];
  };

  it('par un programme : en corbeille', async () => {
    expect(
      await destroy({ type: 'apiKey', workspace, apiKey: {} }),
    ).toMatchObject({ kind: 'soft-delete' });
  });

  it('par une personne : pour de bon', async () => {
    expect(await destroy(contextOf(buildSessionRequest()))).toMatchObject({
      kind: 'delete',
    });
  });
});

describe('durée de la corbeille', () => {
  const daysKept = async (trashRetentionDays: number) => {
    const deleteSoftDeletedRecords = jest.fn(async () => 0);
    const service = Object.assign(
      Object.create(TrashCleanupService.prototype),
      {
        logger: { log: jest.fn() },
        maxRecordsPerWorkspace: 10,
        flatEntityMapsCacheService: {
          getOrRecomputeManyOrAllFlatEntityMaps: async () => ({
            flatObjectMetadataMaps: {
              byUniversalIdentifier: { personne: { nameSingular: 'person' } },
            },
          }),
        },
        deleteSoftDeletedRecords,
      },
    ) as TrashCleanupService;

    await service.cleanupWorkspaceTrash({
      workspaceId: workspace.id,
      trashRetentionDays,
    });

    const [{ cutoffDate }] = (
      deleteSoftDeletedRecords.mock.calls as unknown as [{ cutoffDate: Date }][]
    )[0];

    return Math.round((Date.now() - cutoffDate.getTime()) / 86_400_000);
  };

  it('jamais moins de 30 jours, même réglée à 0', async () => {
    expect(await daysKept(0)).toBeGreaterThanOrEqual(29);
    expect(await daysKept(14)).toBeGreaterThanOrEqual(29);
  });

  it('plus longue si l espace le demande', async () => {
    expect(await daysKept(90)).toBeGreaterThanOrEqual(89);
  });

  it('un réglage plus court est relevé en base', async () => {
    const update = jest.fn();
    const job = new TrashCleanupCronJob(
      { update, find: async () => [] } as never,
      {} as never,
      {} as never,
    );

    await job.handle();
    expect(update).toHaveBeenCalledWith(
      {
        trashRetentionDays: expect.objectContaining({
          _type: 'lessThan',
          _value: 30,
        }),
      },
      { trashRetentionDays: 30 },
    );
  });
});
