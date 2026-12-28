import { effacerCopiesHistorique } from 'src/engine/core-modules/veridian-historique/effacer-copies-historique.util';
import { TimelineActivityService } from 'src/modules/timeline/services/timeline-activity.service';

const ESPACE = '11111111-1111-4111-8111-111111111111';
const OBJET = { id: '22222222-2222-4222-8222-222222222222', nameSingular: 'appel' };
const FICHE = '33333333-3333-4333-8333-333333333333';
const AUTRE = '44444444-4444-4444-8444-444444444444';
const HORS = new Set(['transcription', 'enregistrement', 'position']);

const modif = (recordId: string, diff: Record<string, unknown>) =>
  ({ recordId, properties: { diff, updatedFields: Object.keys(diff) } }) as never;
const jouer = async (events: never[], action = 'updated', historiquePropre = true, champs: ReadonlySet<string> = HORS) => {
  const requete = jest.fn().mockResolvedValue([]);
  const transaction = jest.fn((travail: (r: typeof requete) => Promise<void>) => travail(requete));

  await effacerCopiesHistorique({ workspaceId: ESPACE, objet: OBJET, events, action, champsHorsHistorique: champs, historiquePropre, transaction });
  expect(transaction).toHaveBeenCalledTimes(requete.mock.calls.length > 0 ? 1 : 0);

  return requete.mock.calls as [string, [string[], string[], string]][];
};

describe('les copies du son et du texte quittent l’historique avec eux', () => {
  it('texte et son vidés : les copies de cette fiche partent, et d’elle seule', async () => {
    const [[sql, params], ...reste] = await jouer([
      modif(FICHE, {
        transcription: { before: 'Bonjour', after: '' },
        enregistrement: { before: [{ fileId: 'f' }], after: [] },
        moteurTranscription: { before: 'x', after: '' },
      }),
      modif(AUTRE, { titre: { before: 'a', after: '' } }),
    ]);

    expect(reste).toHaveLength(0);
    expect(params).toEqual([['enregistrement', 'transcription'], [FICHE], OBJET.id]);
    expect(sql).toContain('"targetAppelId" = ANY($2::uuid[])');
    expect(sql).toContain('"linkedRecordId" = ANY($2::uuid[]) AND "linkedObjectMetadataId" = $3::uuid');
    expect(sql).not.toMatch(/DELETE/i);
  });

  it('un texte ajouté ou corrigé n’efface rien', async () => {
    expect(await jouer([modif(FICHE, { transcription: { before: '', after: 'Bonjour' } })])).toHaveLength(0);
    expect(await jouer([modif(FICHE, { transcription: { before: 'Bonjour', after: 'Bonsoir' } })])).toHaveLength(0);
    expect(await jouer([modif(FICHE, { transcription: { before: '', after: null } })])).toHaveLength(0);
  });

  it('un champ gardé dans l’historique y reste, même vidé', async () => {
    expect(await jouer([modif(FICHE, { titre: { before: 'a', after: '' } })])).toHaveLength(0);
    expect(await jouer([modif(FICHE, { transcription: { before: 'a', after: '' } })], 'updated', true, new Set())).toHaveLength(0);
  });

  it('fiche supprimée : toutes ses copies partent, avant que la destruction ne coupe le lien', async () => {
    const appels = await jouer([modif(FICHE, {})], 'deleted');

    expect(appels[0][1]).toEqual([[...HORS].sort(), [FICHE], OBJET.id]);
    expect(await jouer([modif(FICHE, {})], 'created')).toHaveLength(0);
    expect(await jouer([modif(FICHE, {})], 'restored')).toHaveLength(0);
  });

  it('objet sans chronologie propre : aucune colonne inexistante', async () => {
    const [[sql]] = await jouer([modif(FICHE, { transcription: { before: 'a', after: '' } })], 'updated', false);

    expect(sql).not.toContain('targetAppelId');
  });

  it('branché dans le service natif, avant l’écriture du nouvel événement', async () => {
    const ordre: string[] = [];
    const service = new TimelineActivityService(
      {
        upsertTimelineActivities: async () => void ordre.push('ecrire'),
        updateLinkedTimelineActivitiesHappensAt: async () => undefined,
      } as never,
      {
        executeInWorkspaceContext: (f: () => unknown) => f(),
        runInWorkspaceTransaction: (f: (t: unknown) => unknown) => f({ executeRawQuery: async (sql: string) => void ordre.push(sql.slice(0, 6)) }),
        getRepositoryWithoutPermissionChecks: () => ({ find: async () => [] }),
      } as never,
      {
        getRulesForEventBatch: async () => ({
          sourceRules: [{ actions: ['updated'], targetShape: { kind: 'SELF' }, sourceFlatObjectMetadata: OBJET }],
          junctionRules: [],
          nonAuditLoggedFieldNames: HORS,
          flatFieldMetadataMaps: {},
          resolveTimelineActivityType: () => ({ id: 't', snapshot: {} }),
        }),
      } as never,
      {} as never,
    );

    await service.upsertEvents({
      name: 'appel.updated',
      workspaceId: ESPACE,
      objectMetadata: OBJET,
      events: [modif(FICHE, { transcription: { before: 'a', after: '' }, moteurTranscription: { before: 'x', after: '' } })],
    } as never);
    expect(ordre[0]).toBe('UPDATE');
  });
});
