import { FieldMetadataType } from 'twenty-shared/types';

import { FilesFieldModule } from 'src/engine/core-modules/file/files-field/files-field.module';
import { FichiersRetiresListener } from 'src/engine/core-modules/veridian-historique/fichiers-retires.listener';

const CHAMPS = [
  { id: 'f1', universalIdentifier: 'u1', name: 'enregistrement', type: FieldMetadataType.FILES, isAuditLogged: false },
  { id: 'f2', universalIdentifier: 'u2', name: 'pieces', type: FieldMetadataType.FILES, isAuditLogged: true },
  { id: 'f3', universalIdentifier: 'u3', name: 'transcription', type: FieldMetadataType.TEXT, isAuditLogged: false },
];
const son = (...ids: string[]) => ids.map((fileId) => ({ fileId, label: `${fileId}.ogg` }));

const jouer = async (...modifications: Array<Record<string, { before: unknown; after: unknown }>>) => {
  const add = jest.fn();
  const lireChamps = jest.fn().mockResolvedValue({
    flatFieldMetadataMaps: {
      byUniversalIdentifier: Object.fromEntries(CHAMPS.map((c) => [c.universalIdentifier, c])),
      universalIdentifierById: Object.fromEntries(CHAMPS.map((c) => [c.id, c.universalIdentifier])),
    },
  });
  const listener = new FichiersRetiresListener({ add } as never, { getOrRecomputeManyOrAllFlatEntityMaps: lireChamps } as never);

  await listener.handleUpdatedEvent({
    name: 'appel.updated',
    workspaceId: 'w',
    objectMetadata: { id: 'o', nameSingular: 'appel', fieldIds: CHAMPS.map((c) => c.id) },
    events: modifications.map((diff, i) => ({
      recordId: `r${i}`,
      properties: {
        diff,
        updatedFields: Object.keys(diff),
        before: Object.fromEntries(Object.entries(diff).map(([k, d]) => [k, d.before])),
        after: Object.fromEntries(Object.entries(diff).map(([k, d]) => [k, d.after])),
      },
    })),
  } as never);

  return { detruits: add.mock.calls.flatMap(([, donnees]) => donnees.fileIds), lireChamps };
};

// 28/12/2026 : « Effacer » vidait la fiche, et les 382 Ko du son restaient dans le stockage.
describe("le son retiré d'une fiche d'appel", () => {
  it('est détruit du stockage', async () => {
    expect((await jouer({ enregistrement: { before: son('a'), after: [] } })).detruits).toEqual(['a']);
    expect((await jouer({ enregistrement: { before: son('a'), after: null } })).detruits).toEqual(['a']);
  });

  it('seul le fichier retiré part, un fichier encore porté reste', async () => {
    expect((await jouer({ enregistrement: { before: son('a', 'b'), after: son('b') } })).detruits).toEqual(['a']);
    expect(
      (await jouer({ enregistrement: { before: son('a'), after: [] } }, { enregistrement: { before: [], after: son('a') } })).detruits,
    ).toEqual([]);
  });

  it("un champ gardé dans l'historique suit le comportement natif", async () => {
    expect((await jouer({ pieces: { before: son('p'), after: [] } })).detruits).toEqual([]);
  });

  it('une modification sans fichier ne lit rien', async () => {
    const { detruits, lireChamps } = await jouer({ transcription: { before: 'x', after: '' } });

    expect(detruits).toEqual([]);
    expect(lireChamps).not.toHaveBeenCalled();
  });

  it('le détecteur est branché dans le module natif', () => {
    expect(Reflect.getMetadata('providers', FilesFieldModule)).toContain(FichiersRetiresListener);
  });
});
