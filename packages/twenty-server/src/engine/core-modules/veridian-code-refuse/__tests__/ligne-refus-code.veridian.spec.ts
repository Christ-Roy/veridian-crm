import { ligneRefusCode } from 'src/engine/core-modules/veridian-code-refuse/utils/ligne-refus-code.util';

// Même expression que l'alerte Loki vrd-crm-code-refuse (veridian-securite.yaml), groupes nommés à la façon JavaScript.
const ALERTE =
  /VERIDIAN_CODE_REFUSE workspace=(?<espace>[^ "]+) application=(?<application>[^ "]+) logicFunction=(?<fonction>[^ "]+) workflow=(?<automatisation>[0-9A-Za-z-]+)/;

describe('ligneRefusCode (Veridian, 24/12/2026)', () => {
  it('une fonction déclenchée : les quatre champs sont lus par l’alerte', () => {
    const groupes = ALERTE.exec(
      ligneRefusCode({
        workspaceId: '38627be0-428f-4924-aa67-4a35884ba7b4',
        applicationUniversalIdentifier: '430b7fdb-13d1-4ef6-9b5d-12e557e5afb9',
        logicFunctionId: 'e368b8bb-b208-4cc1-ac84-d089d4d2a279',
        workflowId: null,
      }),
    )?.groups;

    expect(groupes).toEqual({
      espace: '38627be0-428f-4924-aa67-4a35884ba7b4',
      application: '430b7fdb-13d1-4ef6-9b5d-12e557e5afb9',
      fonction: 'e368b8bb-b208-4cc1-ac84-d089d4d2a279',
      automatisation: '-',
    });
  });

  it('une étape Code de workflow : « étape-code » et l’automatisation', () => {
    const groupes = ALERTE.exec(
      ligneRefusCode({
        workspaceId: 'w',
        applicationUniversalIdentifier: 'a',
        logicFunctionId: null,
        workflowId: 'wf-1',
      }),
    )?.groups;

    expect(groupes?.fonction).toBe('étape-code');
    expect(groupes?.automatisation).toBe('wf-1');
  });
});
