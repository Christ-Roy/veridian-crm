import { randomUUID } from 'crypto';

import { isDefined } from 'twenty-shared/utils';
import { type QueryRunner } from 'typeorm';

import { ALL_METADATA_ENTITY_BY_METADATA_NAME } from 'src/engine/metadata-modules/flat-entity/constant/all-metadata-entity-by-metadata-name.constant';
import { type AllFlatEntityMaps } from 'src/engine/metadata-modules/flat-entity/types/all-flat-entity-maps.type';
import { getMetadataFlatEntityMapsKey } from 'src/engine/metadata-modules/flat-entity/utils/get-metadata-flat-entity-maps-key.util';
import { type FlatFieldMetadata } from 'src/engine/metadata-modules/flat-field-metadata/types/flat-field-metadata.type';
import { type FlatObjectMetadata } from 'src/engine/metadata-modules/flat-object-metadata/types/flat-object-metadata.type';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { type AllUniversalWorkspaceMigrationAction } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-builder/types/workspace-migration-action-common.type';
import { generateColumnDefinitions } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/utils/generate-column-definitions.util';
import { getWorkspaceSchemaContextForMigration } from 'src/engine/workspace-manager/workspace-migration/workspace-migration-runner/utils/get-workspace-schema-context-for-migration.util';

export const STRUCTURE_BIN_TABLE = '_veridianCorbeille';

type DeletedEntity = { id: string; universalIdentifier: string };

const quote = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

const CREATE_BIN = (bin: string) => `CREATE TABLE IF NOT EXISTS ${bin} (
  "id" bigserial PRIMARY KEY,
  "geste" uuid NOT NULL,
  "effaceLe" timestamptz NOT NULL DEFAULT now(),
  "genre" text NOT NULL,
  "source" text NOT NULL,
  "identifiant" text NOT NULL,
  "donnee" jsonb NOT NULL
)`;

const CASCADES = `SELECT child.relname AS "child", parent.relname AS "parent", attribute.attname AS "column"
  FROM pg_constraint c
  JOIN pg_class child ON child.oid = c.conrelid
  JOIN pg_class parent ON parent.oid = c.confrelid
  JOIN pg_attribute attribute ON attribute.attrelid = c.conrelid AND attribute.attnum = c.conkey[1]
 WHERE c.contype = 'f' AND c.confdeltype = 'c' AND array_length(c.conkey, 1) = 1
   AND c.connamespace = 'core'::regnamespace`;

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
  const bin = `${quote(schemaName)}.${quote(STRUCTURE_BIN_TABLE)}`;
  const gesture = randomUUID();

  await queryRunner.query(CREATE_BIN(bin));
  await keepDefinitions({ queryRunner, bin, gesture, deletedByMetadataName });
  await keepRecords({
    queryRunner,
    bin,
    gesture,
    workspaceId,
    allFlatEntityMaps,
    deletedByMetadataName,
  });
};

// PostgreSQL itself says what each deletion takes with it: the copy follows the same cascades.
const keepDefinitions = async ({
  queryRunner,
  bin,
  gesture,
  deletedByMetadataName,
}: {
  queryRunner: Pick<QueryRunner, 'query' | 'connection'>;
  bin: string;
  gesture: string;
  deletedByMetadataName: Map<string, DeletedEntity[]>;
}): Promise<void> => {
  const cascades = (await queryRunner.query(CASCADES)) as {
    child: string;
    parent: string;
    column: string;
  }[];
  const kept = new Map<string, Set<string>>();
  const queue: { table: string; ids: string[] }[] = [];
  const visit = (table: string, ids: string[]) => {
    const known = kept.get(table) ?? new Set<string>();
    const fresh = ids.filter((id) => !known.has(id));

    fresh.forEach((id) => known.add(id));
    kept.set(table, known);

    if (fresh.length > 0) {
      queue.push({ table, ids: fresh });
    }
  };

  for (const [metadataName, entities] of deletedByMetadataName) {
    visit(
      queryRunner.connection.getMetadata(
        ALL_METADATA_ENTITY_BY_METADATA_NAME[
          metadataName as keyof typeof ALL_METADATA_ENTITY_BY_METADATA_NAME
        ],
      ).tableName,
      entities.map(({ id }) => id),
    );
  }

  for (let next = queue.shift(); isDefined(next); next = queue.shift()) {
    const { table, ids } = next;

    await queryRunner.query(
      `INSERT INTO ${bin} ("geste", "genre", "source", "identifiant", "donnee")
       SELECT $1, 'definition', $2, t."id"::text, to_jsonb(t) FROM core.${quote(table)} t WHERE t."id" = ANY($3::uuid[])`,
      [gesture, table, ids],
    );

    for (const { child, column } of cascades.filter(
      ({ parent }) => parent === table,
    )) {
      const children = (await queryRunner.query(
        `SELECT "id" FROM core.${quote(child)} WHERE ${quote(column)} = ANY($1::uuid[])`,
        [ids],
      )) as { id: string }[];

      visit(
        child,
        children.map(({ id }) => id),
      );
    }
  }
};

const keepRecords = async ({
  queryRunner,
  bin,
  gesture,
  workspaceId,
  allFlatEntityMaps,
  deletedByMetadataName,
}: {
  queryRunner: Pick<QueryRunner, 'query'>;
  bin: string;
  gesture: string;
  workspaceId: string;
  allFlatEntityMaps: AllFlatEntityMaps;
  deletedByMetadataName: Map<string, DeletedEntity[]>;
}): Promise<void> => {
  const objects = (deletedByMetadataName.get('objectMetadata') ??
    []) as unknown as FlatObjectMetadata[];
  const fields = (deletedByMetadataName.get('fieldMetadata') ??
    []) as unknown as FlatFieldMetadata[];
  const deletedObjectIds = new Set(objects.map(({ id }) => id));
  const keep = async (
    flatObjectMetadata: FlatObjectMetadata,
    genre: 'fiche' | 'valeur',
    columnNames: string[] | undefined,
  ) => {
    const { schemaName, tableName } = getWorkspaceSchemaContextForMigration({
      workspaceId,
      objectMetadata: flatObjectMetadata,
    });
    const table = `${quote(schemaName)}.${quote(tableName)}`;
    const existing = (
      (await queryRunner.query(
        `SELECT column_name AS "name" FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = $2 AND is_generated = 'NEVER'`,
        [schemaName, tableName],
      )) as { name: string }[]
    ).map(({ name }) => name);
    const kept = (columnNames ?? existing).filter((name) =>
      existing.includes(name),
    );

    if (!existing.includes('id') || kept.length === 0) {
      return;
    }

    const filter =
      genre === 'valeur'
        ? `WHERE ${kept.map((name) => `t.${quote(name)} IS NOT NULL`).join(' OR ')}`
        : '';

    await queryRunner.query(
      `INSERT INTO ${bin} ("geste", "genre", "source", "identifiant", "donnee")
       SELECT $1, $2, $3, t."id"::text,
              (SELECT to_jsonb(k) FROM (SELECT ${kept.map((name) => `t.${quote(name)}`).join(', ')}) k)
         FROM ${table} t ${filter}`,
      [gesture, genre, tableName],
    );
  };

  for (const flatObjectMetadata of objects) {
    await keep(flatObjectMetadata, 'fiche', undefined);
  }

  for (const flatFieldMetadata of fields) {
    if (deletedObjectIds.has(flatFieldMetadata.objectMetadataId)) {
      continue;
    }

    const flatObjectMetadata = Object.values(
      allFlatEntityMaps.flatObjectMetadataMaps?.byUniversalIdentifier ?? {},
    ).find((object) => object?.id === flatFieldMetadata.objectMetadataId);

    if (isDefined(flatObjectMetadata)) {
      await keep(
        flatObjectMetadata,
        'valeur',
        generateColumnDefinitions({
          flatFieldMetadata,
          flatObjectMetadata,
          workspaceId,
        }).map(({ name }) => name),
      );
    }
  }
};
