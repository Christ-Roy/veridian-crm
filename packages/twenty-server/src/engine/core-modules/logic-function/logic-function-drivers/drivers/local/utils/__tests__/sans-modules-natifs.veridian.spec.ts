import { buildLocalChildProcessNodeFlags } from 'src/engine/core-modules/logic-function/logic-function-drivers/drivers/local/utils/build-local-child-process-node-flags.util';

// Veridian (30/11/2026) : une fonction d'app tourne sous le modèle de permissions de Node, sans module natif,
// sans processus enfant ni worker : sinon elle lirait l'environnement du serveur.
describe('fonction LOCAL : cloisonnement Veridian', () => {
  const drapeaux = buildLocalChildProcessNodeFlags({
    readableDirectories: ['/execution'],
    writableDirectory: '/execution/tmp',
    shouldAllowNetwork: true,
  });

  it('active le modèle de permissions', () => {
    expect(drapeaux[0]).toBe('--permission');
  });

  it.each(['--allow-addons', '--allow-child-process', '--allow-worker', '--allow-wasi'])(
    'refuse %s',
    (drapeau) => {
      expect(drapeaux).not.toContain(drapeau);
    },
  );

  it("n'ouvre en écriture que le temporaire", () => {
    expect(drapeaux.filter((d) => d.startsWith('--allow-fs-write'))).toEqual([
      '--allow-fs-write=/execution/tmp',
    ]);
  });
});
