import { Injectable } from '@nestjs/common';

import { type ObjectRecordUpdateEvent } from 'twenty-shared/database-events';
import { FieldMetadataType } from 'twenty-shared/types';

import { OnDatabaseBatchEvent } from 'src/engine/api/graphql/graphql-query-runner/decorators/on-database-batch-event.decorator';
import { DatabaseEventAction } from 'src/engine/api/graphql/graphql-query-runner/enums/database-event-action';
import { getFlatFieldsFromFlatObjectMetadata } from 'src/engine/api/graphql/workspace-schema-builder/utils/get-flat-fields-for-flat-object-metadata.util';
import {
  FilesFieldDeletionJob,
  type FilesFieldDeletionJobData,
} from 'src/engine/core-modules/file/files-field/jobs/files-field-deletion.job';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { WorkspaceManyOrAllFlatEntityMapsCacheService } from 'src/engine/metadata-modules/flat-entity/services/workspace-many-or-all-flat-entity-maps-cache.service';
import { type WorkspaceEventBatch } from 'src/engine/workspace-event-emitter/types/workspace-event-batch.type';

const fichiers = (valeur: unknown): string[] =>
  Array.isArray(valeur)
    ? valeur
        .map((element) => element?.fileId)
        .filter((id): id is string => typeof id === 'string')
    : [];

// Twenty ne détruit un fichier qu'avec sa fiche : retiré d'une fiche qui reste, il demeurait dans le stockage. Pour un champ
// sorti de l'historique (le son d'un appel), retirer veut dire effacer (RGPD, 28/12/2026). Les autres champs gardent le
// comportement natif : leur historique montre encore l'ancien fichier.
@Injectable()
export class FichiersRetiresListener {
  constructor(
    @InjectMessageQueue(MessageQueue.deleteCascadeQueue)
    private readonly messageQueueService: MessageQueueService,
    private readonly flatEntityMapsCacheService: WorkspaceManyOrAllFlatEntityMapsCacheService,
  ) {}

  @OnDatabaseBatchEvent('*', DatabaseEventAction.UPDATED)
  async handleUpdatedEvent({
    workspaceId,
    objectMetadata,
    events,
  }: WorkspaceEventBatch<ObjectRecordUpdateEvent>) {
    const retires = events.flatMap(({ properties }) =>
      Object.entries(
        (properties.diff ?? {}) as Record<
          string,
          { before?: unknown; after?: unknown } | undefined
        >,
      ).flatMap(([champ, d]) =>
        fichiers(d?.before).map((fileId) => ({ champ, fileId })),
      ),
    );

    // Ce code passe à chaque modification du CRM : rien n'est lu si aucun fichier n'est en jeu.
    if (retires.length === 0) return;

    const { flatFieldMetadataMaps } =
      await this.flatEntityMapsCacheService.getOrRecomputeManyOrAllFlatEntityMaps(
        { workspaceId, flatMapsKeys: ['flatFieldMetadataMaps'] },
      );
    const champsHorsHistorique = new Set(
      getFlatFieldsFromFlatObjectMetadata(objectMetadata, flatFieldMetadataMaps)
        .filter(
          (champ) =>
            champ.type === FieldMetadataType.FILES &&
            champ.isAuditLogged === false,
        )
        .map(({ name }) => name),
    );
    const encorePortes = new Set(
      events.flatMap(({ properties }) =>
        Object.values(properties.after ?? {}).flatMap(fichiers),
      ),
    );
    const fileIds = [
      ...new Set(
        retires
          .filter(
            ({ champ, fileId }) =>
              champsHorsHistorique.has(champ) && !encorePortes.has(fileId),
          )
          .map(({ fileId }) => fileId),
      ),
    ];

    if (fileIds.length === 0) return;

    await this.messageQueueService.add<FilesFieldDeletionJobData>(
      FilesFieldDeletionJob.name,
      { workspaceId, fileIds },
      { workspaceId, isWorkspaceJob: true },
    );
  }
}
