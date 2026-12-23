import { readFileSync } from 'fs';
import { join } from 'path';

import { parse } from 'graphql';

import { useJournalOperationsLentes } from 'src/engine/core-modules/veridian-observabilite/use-journal-operations-lentes.hook';

// Une opération lente se nomme dans le journal, avec la part du résolveur ; une opération rapide ne laisse rien.
type Crochets = {
  onRequest: (p: unknown) => void;
  onExecute: (p: unknown) => { onExecuteDone: () => void };
  onResponse: (p: unknown) => void;
};

const jouer = (dureeAvantMs: number, dureeExecutionMs: number, env: NodeJS.ProcessEnv = {}) => {
  let horloge = 0;
  const warn = jest.fn();
  const plugin = useJournalOperationsLentes('metadata', { logger: { warn }, maintenant: () => horloge, env }) as unknown as Crochets;
  const req = { body: { operationName: 'ObjectMetadataItems' } };

  plugin.onRequest({ serverContext: { req } });
  horloge += dureeAvantMs;
  const execution = plugin.onExecute({
    args: {
      operationName: 'ObjectMetadataItems',
      document: parse('query ObjectMetadataItems { objects { totalCount } currentUser { id } }'),
      contextValue: { req, workspace: { id: 'espace-1' } },
    },
  });

  horloge += dureeExecutionMs;
  execution.onExecuteDone();
  plugin.onResponse({ serverContext: { req } });

  return warn;
};

describe('journal des opérations GraphQL lentes', () => {
  it('nomme une opération lente, ses champs, la part du résolveur et l’espace', () => {
    const warn = jouer(40_000, 4_000);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe(
      'graphql_lent portee=metadata operation=ObjectMetadataItems champs=objects,currentUser total_ms=44000 execution_ms=4000 espace=espace-1',
    );
  });

  it('une opération rapide ne laisse aucune ligne', () => {
    expect(jouer(100, 200)).not.toHaveBeenCalled();
  });

  it('le seuil se règle par VERIDIAN_GRAPHQL_LENT_MS', () => {
    expect(jouer(100, 200, { VERIDIAN_GRAPHQL_LENT_MS: '250' })).toHaveBeenCalledTimes(1);
    expect(jouer(100, 200, { VERIDIAN_GRAPHQL_LENT_MS: 'n importe quoi' })).not.toHaveBeenCalled();
  });

  it('une requête jamais exécutée (refusée avant) se dit sans exécution', () => {
    let horloge = 0;
    const warn = jest.fn();
    const plugin = useJournalOperationsLentes('metadata', { logger: { warn }, maintenant: () => horloge, env: {} }) as unknown as Crochets;
    const req = { body: { operationName: 'Refusee' } };

    plugin.onRequest({ serverContext: { req } });
    horloge += 6_000;
    plugin.onResponse({ serverContext: { req } });

    expect(warn.mock.calls[0][0]).toContain('operation=Refusee champs=? total_ms=6000 execution_ms=aucune');
  });

  it('branché sur /metadata (patch déclaré dans VERIDIAN-PATCHES.md)', () => {
    const fabrique = readFileSync(join(__dirname, '../../../api/graphql/metadata.module-factory.ts'), 'utf8');

    expect(fabrique).toContain("useJournalOperationsLentes('metadata')");
  });
});
