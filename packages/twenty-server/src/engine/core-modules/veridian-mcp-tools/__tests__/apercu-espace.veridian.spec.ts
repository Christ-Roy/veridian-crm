jest.mock('src/engine/twenty-orm/workspace-orm.manager', () => ({
  WorkspaceOrmManager: class {},
}));
jest.mock(
  'src/engine/metadata-modules/flat-entity/services/workspace-many-or-all-flat-entity-maps-cache.service',
  () => ({ WorkspaceManyOrAllFlatEntityMapsCacheService: class {} }),
);

import { STANDARD_OBJECTS } from 'twenty-shared/metadata';

import { startOfTomorrow } from 'src/engine/core-modules/veridian-mcp-tools/start-of-tomorrow.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { ApercuEspaceTool } from 'src/engine/core-modules/veridian-mcp-tools/tools/apercu-espace.tool';

const MEMBRE = 'membre-1';
const PERSONNE = {
  type: 'user',
  userWorkspaceId: 'uw-1',
  workspaceMemberId: MEMBRE,
  workspaceMember: { timeZone: 'Europe/Paris' },
};

type Where = Record<string, { value?: unknown } | string>;
type Nombres = {
  contacts?: number;
  affaires?: number;
  taches?: number;
  reponses?: number;
};

const jouer = async (
  nombres: Nombres,
  authContext: unknown = PERSONNE,
  liaisons = true,
) => {
  const lus: { objet: string; where: Where; sous: unknown }[] = [];
  const orm = {
    executeInWorkspaceContext: async (lire: () => unknown, sous: unknown) => {
      const avant = lus.length;
      const rendu = lire();

      lus.slice(avant).forEach((lecture) => (lecture.sous = sous));

      return rendu;
    },
    getRepository: (objet: string) => ({
      count: async ({ where }: { where: Where }) => {
        lus.push({ objet, where, sous: undefined });

        const nombre =
          objet === 'person'
            ? nombres.contacts
            : objet === 'opportunity'
              ? nombres.affaires
              : 'dueAt' in where
                ? nombres.taches
                : nombres.reponses;

        if (nombre === undefined) throw new Error('lecture refusée');

        return nombre;
      },
    }),
  };
  const cartes = {
    getOrRecomputeManyOrAllFlatEntityMaps: async () => ({
      flatFieldMetadataMaps: {
        byUniversalIdentifier: {
          ailleurs: {
            name: 'hubExtId',
            isActive: true,
            objectMetadataUniversalIdentifier: 'autre-objet',
          },
          ...(liaisons
            ? {
                cle: {
                  name: 'hubExtId',
                  isActive: true,
                  objectMetadataUniversalIdentifier:
                    STANDARD_OBJECTS.task.universalIdentifier,
                },
              }
            : {}),
        },
      },
    }),
  };
  const sortie = await new ApercuEspaceTool({
    get: (service: unknown) => (service === WorkspaceOrmManager ? orm : cartes),
  } as never).execute({
    input: {},
    context: { workspaceId: 'ws', authContext },
  } as never);

  return { lus, sortie, apercu: sortie.result as Record<string, unknown> };
};

describe('apercu_espace : les chiffres du CRM sur le tableau de bord du Hub', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2027-01-01T14:00:00Z') });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('rend trois chiffres et ce qui attend la personne', async () => {
    const { apercu } = await jouer({
      contacts: 120,
      affaires: 7,
      taches: 3,
      reponses: 2,
    });

    expect(apercu.indicateurs).toMatchObject([
      { libelle: 'Contacts', valeur: 120 },
      { libelle: 'Affaires ouvertes', valeur: 7 },
      { libelle: 'Tâches du jour', valeur: 3 },
    ]);
    expect(apercu.a_faire).toEqual([
      { libelle: 'Tâches du jour', nombre: 3, chemin: '/objects/tasks' },
      {
        genre: 'reponses',
        libelle: 'Réponses de prospects à traiter',
        nombre: 2,
        chemin: '/objects/tasks',
      },
    ]);
    expect(apercu).not.toHaveProperty('vide');
  });

  it('compte sous les droits de la personne, et ses tâches à elle', async () => {
    const { lus } = await jouer({ contacts: 1, affaires: 1, taches: 1 });

    expect(lus).toHaveLength(4);
    expect(lus.every(({ sous }) => sous === PERSONNE)).toBe(true);
    expect(lus[2].where).toMatchObject({
      assigneeId: MEMBRE,
      dueAt: { value: new Date('2027-01-01T23:00:00Z') },
    });
    expect(JSON.stringify(lus[2].where.status)).toContain('DONE');
  });

  it('une réponse de prospect n est jamais aussi une tâche du jour', async () => {
    const { lus } = await jouer({ contacts: 1, affaires: 1, taches: 1 });
    const cle = JSON.stringify(lus[2].where.hubExtId);

    expect(cle).toContain('notifuse:reponse:%');
    expect(cle).toContain('"_type":"not"');
    expect(JSON.stringify(lus[3].where.hubExtId)).not.toContain('"_type":"not"');
    expect(JSON.stringify(lus[3].where.assigneeId)).toContain(MEMBRE);
    expect(JSON.stringify(lus[3].where.status)).toContain('DONE');
  });

  it('un calcul en échec se retire, il ne devient jamais 0', async () => {
    const { apercu } = await jouer({ contacts: 4, taches: 0 });

    expect(apercu.indicateurs).toMatchObject([
      { libelle: 'Contacts' },
      { libelle: 'Tâches du jour', valeur: 0 },
    ]);
  });

  it('rien à faire : liste vide ; un nombre inconnu : pas de liste', async () => {
    const tout = { contacts: 1, affaires: 1, taches: 0, reponses: 0 };

    expect((await jouer(tout)).apercu.a_faire).toEqual([]);
    expect(
      (await jouer({ ...tout, reponses: undefined })).apercu,
    ).not.toHaveProperty('a_faire');
    expect(
      (await jouer({ ...tout, taches: 5, reponses: undefined })).apercu.a_faire,
    ).toMatchObject([{ nombre: 5 }]);
  });

  it('sans l app Liaisons : les tâches se comptent, aucune réponse n est cherchée', async () => {
    const { apercu, lus } = await jouer(
      { contacts: 1, affaires: 1, taches: 2 },
      PERSONNE,
      false,
    );

    expect(lus).toHaveLength(3);
    expect(lus[2].where).not.toHaveProperty('hubExtId');
    expect(apercu.a_faire).toMatchObject([{ nombre: 2 }]);
  });

  it('un espace neuf a sa phrase', async () => {
    const { apercu } = await jouer({ contacts: 0, affaires: 0, taches: 0 });

    expect(apercu.vide).toEqual(expect.any(String));
  });

  it('refuse une clé API, sans rien lire', async () => {
    const { sortie, lus } = await jouer({}, { type: 'apiKey' });

    expect(sortie.success).toBe(false);
    expect(lus).toEqual([]);
  });

  it('demain commence à minuit chez la personne', () => {
    const soir = new Date('2027-01-01T22:30:00Z');

    expect(startOfTomorrow(soir, 'Europe/Paris').toISOString()).toBe(
      '2027-01-01T23:00:00.000Z',
    );
    expect(startOfTomorrow(soir, 'America/New_York').toISOString()).toBe(
      '2027-01-02T05:00:00.000Z',
    );
    expect(startOfTomorrow(soir, 'system')).toEqual(
      startOfTomorrow(soir, 'Europe/Paris'),
    );
  });
});
