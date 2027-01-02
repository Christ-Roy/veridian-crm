import { isDefined } from 'twenty-shared/utils';
import { type QueryRunner } from 'typeorm';

import {
  keepDefinitions,
  keepRecords,
  openGesture,
} from 'src/engine/core-modules/veridian-corbeille/utils/structure-bin-sql.util';
import { ALL_METADATA_ENTITY_BY_METADATA_NAME } from 'src/engine/metadata-modules/flat-entity/constant/all-metadata-entity-by-metadata-name.constant';
import { type AllFlatEntityMaps } from 'src/engine/metadata-modules/flat-entity/types/all-flat-entity-maps.type';
import { getMetadataFlatEntityMapsKey } from 'src/engine/metadata-modules/flat-entity/utils/get-metadata-flat-entity-maps-key.util';
import { type FlatFieldMetadata } from 'src/engine/metadata-modules/flat-field-metadata/types/flat-field-metadata.type';
import { type FlatObjectMetadata } from 'src/engine/metadata-modules/flat-object-metadata/types/flat-object-metadata.type';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { type AllUniversalWorkspaceMigrationAction } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-builder/types/workspace-migration-action-common.type';
import { generateColumnDefinitions } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/utils/generate-column-definitions.util';
import { getWorkspaceSchemaContextForMigration } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/utils/get-workspace-schema-context-for-migration.util';

type DeletedEntity = { id: string; universalIdentifier: string };

// Parente, 02/01/2027 : supprimer un objet, un champ, une vue, une automatisation ou une app effaçait tout sur-le-champ.
// La copie part dans la transaction qui efface : soit les deux, soit rien. Rien ne purge cette table.
export const keepDeletedStructure = async ({
  queryRunner,
  workspaceId,
  actions,
  allFlatEntityMaps,
}: {
  queryRunner: Pick<QueryRunner, 'query' | 'connection'>;
  workspaceId: string;
  actions: readonly AllUniversalWorkspaceMigrationAction[];
  allFlatEntityMaps: AllFlatEntityMaps;
}): Promise<void> => {
  const deletedByMetadataName = new Map<string, DeletedEntity[]>();

  for (const action of actions) {
    if (action.type !== 'delete') {
      continue;
    }

    const maps = allFlatEntityMaps[
      getMetadataFlatEntityMapsKey(action.metadataName)
    ] as unknown as
      | { byUniversalIdentifier: Partial<Record<string, DeletedEntity>> }
      | undefined;
    const entity = maps?.byUniversalIdentifier[action.universalIdentifier];

    if (isDefined(entity)) {
      deletedByMetadataName.set(action.metadataName, [
        ...(deletedByMetadataName.get(action.metadataName) ?? []),
        entity,
      ]);
    }
  }

  if (deletedByMetadataName.size === 0) {
    return;
  }

  const schemaName = getWorkspaceSchemaName(workspaceId);
  const gesture = await openGesture(queryRunner, schemaName);

  await keepDefinitions(
    queryRunner,
    schemaName,
    gesture,
    [...deletedByMetadataName].map(([metadataName, entities]) => ({
      table: queryRunner.connection.getMetadata(
        ALL_METADATA_ENTITY_BY_METADATA_NAME[
          metadataName as keyof typeof ALL_METADATA_ENTITY_BY_METADATA_NAME
        ],
      ).tableName,
      ids: entities.map(({ id }) => id),
    })),
  );

  const objects = (deletedByMetadataName.get('objectMetadata') ??
    []) as unknown as FlatObjectMetadata[];
  const fields = (deletedByMetadataName.get('fieldMetadata') ??
    []) as unknown as FlatFieldMetadata[];
  const deletedObjectIds = new Set(objects.map(({ id }) => id));
  const tableNameOf = (objectMetadata: FlatObjectMetadata) =>
    getWorkspaceSchemaContextForMigration({ workspaceId, objectMetadata })
      .tableName;

  for (const flatObjectMetadata of objects) {
    await keepRecords(
      queryRunner,
      schemaName,
      gesture,
      tableNameOf(flatObjectMetadata),
    );
  }

  for (const flatFieldMetadata of fields) {
    if (deletedObjectIds.has(flatFieldMetadata.objectMetadataId)) {
      continue;
    }

    const flatObjectMetadata = Object.values(
      allFlatEntityMaps.flatObjectMetadataMaps?.byUniversalIdentifier ?? {},
    ).find((object) => object?.id === flatFieldMetadata.objectMetadataId);

    if (isDefined(flatObjectMetadata)) {
      await keepRecords(
        queryRunner,
        schemaName,
        gesture,
        tableNameOf(flatObjectMetadata),
        generateColumnDefinitions({
          flatFieldMetadata,
          flatObjectMetadata,
          workspaceId,
        }).map(({ name }) => name),
      );
    }
  }
};
