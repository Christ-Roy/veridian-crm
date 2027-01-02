import { FieldMetadataType } from 'twenty-shared/types';

import { keepDeletedStructure } from 'src/engine/core-modules/veridian-corbeille/utils/keep-deleted-structure.util';
import { STRUCTURE_BIN_TABLE } from 'src/engine/core-modules/veridian-corbeille/utils/structure-bin-sql.util';

const WORKSPACE_ID = '20202020-1111-4111-8111-111111111111';

const object = {
  id: 'objet-1',
  universalIdentifier: 'objet-u',
  nameSingular: 'chantier',
  isCustom: true,
};
const field = {
  id: 'champ-1',
  universalIdentifier: 'champ-u',
  name: 'montant',
  type: FieldMetadataType.TEXT,
  objectMetadataId: 'objet-1',
  isNullable: true,
  defaultValue: null,
};
const view = { id: 'vue-1', universalIdentifier: 'vue-u' };
const mapsOf = <T extends { universalIdentifier: string }>(entity: T) => ({
  byUniversalIdentifier: { [entity.universalIdentifier]: entity },
});

const run = async (
  deletions: [metadataName: string, universalIdentifier: string][],
  type = 'delete',
) => {
  const calls: { sql: string; parameters: unknown[] }[] = [];
  const queryRunner = {
    connection: {
      getMetadata: (entity: { name: string }) => ({
        tableName:
          entity.name === 'ObjectMetadataEntity'
            ? 'objectMetadata'
            : entity.name === 'FieldMetadataEntity'
              ? 'fieldMetadata'
              : 'view',
      }),
    },
    query: async (sql: string, parameters: unknown[] = []) => {
      calls.push({ sql, parameters });

      if (sql.startsWith('SELECT child.relname')) {
        return [
          {
            child: 'view',
            parent: 'objectMetadata',
            column: 'objectMetadataId',
          },
          { child: 'viewField', parent: 'view', column: 'viewId' },
          { child: 'view', parent: 'viewField', column: 'boucle' },
        ];
      }

      if (sql.startsWith('SELECT "id" FROM core."viewField"')) {
        return [{ id: 'colonne-1' }];
      }

      if (sql.startsWith('SELECT "id" FROM core."view"')) {
        return [{ id: 'vue-1' }];
      }

      if (sql.includes('information_schema.columns')) {
        return ['id', 'name', 'montant'].map((name) => ({
          name,
          stored: true,
        }));
      }

      return [];
    },
  };

  await keepDeletedStructure({
    queryRunner: queryRunner as never,
    workspaceId: WORKSPACE_ID,
    actions: deletions.map(([metadataName, universalIdentifier]) => ({
      type,
      metadataName,
      universalIdentifier,
    })) as never,
    allFlatEntityMaps: {
      flatObjectMetadataMaps: mapsOf(object),
      flatFieldMetadataMaps: mapsOf(field),
      flatViewMaps: mapsOf(view),
    } as never,
  });

  const inserted = calls.filter(({ sql }) => sql.startsWith('INSERT'));

  return {
    calls,
    inserted,
    definitions: inserted
      .filter(({ sql }) => sql.includes(`'definition'`))
      .map(({ parameters }) => [parameters[1], parameters[2]]),
    records: inserted.filter(
      ({ sql }) => !sql.includes(`'definition'`) && !sql.includes(`'forme'`),
    ),
  };
};

describe('copie avant effacement d une structure', () => {
  it('ne fait rien quand rien n est supprimé', async () => {
    expect((await run([['view', 'vue-u']], 'update')).calls).toHaveLength(0);
  });

  it('une vue part avec ses colonnes, une seule fois malgré la boucle', async () => {
    const { definitions, records } = await run([['view', 'vue-u']]);

    expect(definitions).toEqual([
      ['view', ['vue-1']],
      ['viewField', ['colonne-1']],
    ]);
    expect(records).toHaveLength(0);
  });

  it('un objet part avec ce qui en dépend et toutes ses fiches', async () => {
    const { definitions, records } = await run([
      ['objectMetadata', 'objet-u'],
      ['fieldMetadata', 'champ-u'],
    ]);

    expect(definitions.map(([table]) => table)).toEqual([
      'objectMetadata',
      'fieldMetadata',
      'view',
      'viewField',
    ]);
    expect(records).toHaveLength(1);
    expect(records[0].parameters[1]).toBe('fiche');
    expect(records[0].sql).toContain('t."name"');
    expect(records[0].sql).not.toContain('WHERE');
  });

  it('un champ seul part avec ses valeurs, et elles seules', async () => {
    const { records } = await run([['fieldMetadata', 'champ-u']]);

    expect(records).toHaveLength(1);
    expect(records[0].parameters[1]).toBe('valeur');
    expect(records[0].sql).toContain('t."montant" IS NOT NULL');
    expect(records[0].sql).not.toContain('t."name"');
  });

  it('un même geste porte un seul numéro, dans la table de l espace', async () => {
    const { calls, inserted } = await run([['objectMetadata', 'objet-u']]);

    const gestures = inserted.map(({ sql, parameters }) =>
      sql.includes(`'forme'`) ? parameters[3] : parameters[0],
    );

    expect(gestures.length).toBeGreaterThan(2);
    expect(new Set(gestures).size).toBe(1);
    expect(calls[0].sql).toContain(`CREATE TABLE IF NOT EXISTS "workspace_`);
    expect(
      inserted.every(({ sql }) => sql.includes(`."${STRUCTURE_BIN_TABLE}"`)),
    ).toBe(true);
  });
});
