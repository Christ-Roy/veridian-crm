import { Logger } from '@nestjs/common';

import { ToolCategory } from 'twenty-shared/ai';
import { STANDARD_OBJECTS } from 'twenty-shared/metadata';
import { isDefined } from 'twenty-shared/utils';
import { Equal, IsNull, LessThan, Like, Not, Or } from 'typeorm';
import { z } from 'zod';

import { DefineTool } from 'src/engine/core-modules/tool-provider/decorators/define-tool.decorator';
import { BaseTool } from 'src/engine/core-modules/tool-provider/interfaces/base-tool.interface';
import { type ToolExecuteArgs } from 'src/engine/core-modules/tool-provider/types/tool-execute-args.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import {
  findCallerUserAuthContext,
  NO_USER_WORKSPACE,
} from 'src/engine/core-modules/veridian-mcp-tools/caller.util';
import { NativeServices } from 'src/engine/core-modules/veridian-mcp-tools/native-services.service';
import { startOfTomorrow } from 'src/engine/core-modules/veridian-mcp-tools/start-of-tomorrow.util';
import { VERIDIAN_MCP_SESSION_ONLY_POLICY } from 'src/engine/core-modules/veridian-mcp-tools/veridian-mcp-tools-policies.constant';
import { WorkspaceManyOrAllFlatEntityMapsCacheService } from 'src/engine/metadata-modules/flat-entity/services/workspace-many-or-all-flat-entity-maps-cache.service';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';

const apercuEspaceInputSchema = z.object({});

// Key of the « Répondre » tasks born from a prospect's reply. They are their own line, never among the tasks of the day:
// Mail may give the same number, and the Hub then drops ours by its `genre`.
const PROSPECT_REPLY_KEY = 'notifuse:reponse:%';
const TASKS_PATH = '/objects/tasks';

// Veridian (Robert, 01/01/2027): the figures of the CRM card on the Hub's dashboard. Contract `apercu_espace`, shared by
// every app. A count that fails is left out, it never becomes 0; `a_faire` left out means « unknown », empty « nothing to do ».
@DefineTool({
  name: 'apercu_espace',
  category: ToolCategory.METADATA,
  accessPolicy: VERIDIAN_MCP_SESSION_ONLY_POLICY,
  description:
    'Overview of the workspace for the caller: contacts, open opportunities, tasks due today, and what is waiting for them. Counts only what the caller can read.',
})
export class ApercuEspaceTool extends BaseTool<typeof apercuEspaceInputSchema> {
  private readonly logger = new Logger(ApercuEspaceTool.name);
  readonly inputSchema = apercuEspaceInputSchema;

  constructor(private readonly native: NativeServices) {
    super();
  }

  async execute({
    context,
  }: ToolExecuteArgs<typeof apercuEspaceInputSchema>): Promise<ToolOutput> {
    const authContext = findCallerUserAuthContext(context);

    if (!isDefined(authContext)) {
      return NO_USER_WORKSPACE;
    }

    const { workspaceMemberId, workspaceMember } = authContext;
    const ormManager = this.native.get(WorkspaceOrmManager);
    const count = async (
      objectNameSingular: string,
      where: Record<string, unknown> = {},
    ): Promise<number | undefined> => {
      try {
        return await ormManager.executeInWorkspaceContext(
          () => ormManager.getRepository(objectNameSingular).count({ where }),
          authContext,
        );
      } catch (error) {
        this.logger.warn(
          `apercu_espace: ${objectNameSingular} not counted in ${context.workspaceId}: ${error instanceof Error ? error.message : 'unknown'}`,
        );

        return undefined;
      }
    };
    const notDone = Or(IsNull(), Not('DONE'));
    const carriesReplies = await this.carriesProspectReplies(
      context.workspaceId,
    );

    const [contacts, opportunities, tasks, replies] = await Promise.all([
      count('person'),
      count('opportunity', { stage: Or(IsNull(), Not('CUSTOMER')) }),
      count('task', {
        assigneeId: workspaceMemberId,
        status: notDone,
        dueAt: LessThan(startOfTomorrow(new Date(), workspaceMember.timeZone)),
        ...(carriesReplies
          ? { hubExtId: Or(IsNull(), Not(Like(PROSPECT_REPLY_KEY))) }
          : {}),
      }),
      carriesReplies
        ? count('task', {
            assigneeId: Or(IsNull(), Equal(workspaceMemberId)),
            status: notDone,
            hubExtId: Like(PROSPECT_REPLY_KEY),
          })
        : 0,
    ]);

    const indicateurs = [
      { libelle: 'Contacts', valeur: contacts },
      {
        libelle: 'Affaires ouvertes',
        valeur: opportunities,
        detail: 'Toutes les affaires, sauf celles à l’étape client gagné',
      },
      {
        libelle: 'Tâches du jour',
        valeur: tasks,
        detail:
          'Vos tâches à faire aujourd’hui ou en retard, hors réponses de prospects',
      },
    ].filter(({ valeur }) => isDefined(valeur));

    const waiting = [
      { libelle: 'Tâches du jour', nombre: tasks, chemin: TASKS_PATH },
      {
        genre: 'reponses',
        libelle: 'Réponses de prospects à traiter',
        nombre: replies,
        chemin: TASKS_PATH,
      },
    ];
    const aFaire = waiting.filter(({ nombre }) => (nombre ?? 0) > 0);
    const isComplete = waiting.every(({ nombre }) => isDefined(nombre));

    return {
      success: true,
      message: 'Workspace overview',
      result: {
        indicateurs,
        elements: [],
        ...(contacts === 0 && opportunities === 0
          ? { vide: 'Ajoutez vos premiers contacts, ils seront comptés ici.' }
          : {}),
        ...(isComplete || aFaire.length > 0 ? { a_faire: aFaire } : {}),
      },
    };
  }

  // The key is a field of the app « Liaisons »: without the app, no reply ever became a task.
  private async carriesProspectReplies(workspaceId: string): Promise<boolean> {
    const { flatFieldMetadataMaps } = await this.native
      .get(WorkspaceManyOrAllFlatEntityMapsCacheService)
      .getOrRecomputeManyOrAllFlatEntityMaps({
        workspaceId,
        flatMapsKeys: ['flatFieldMetadataMaps'],
      });

    return Object.values(flatFieldMetadataMaps.byUniversalIdentifier).some(
      (field) =>
        field?.name === 'hubExtId' &&
        field.isActive === true &&
        field.objectMetadataUniversalIdentifier ===
          STANDARD_OBJECTS.task.universalIdentifier,
    );
  }
}
