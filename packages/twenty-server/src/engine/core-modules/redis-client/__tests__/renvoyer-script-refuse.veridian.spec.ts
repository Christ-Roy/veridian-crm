import { createServer, type AddressInfo, type Server, type Socket } from 'net';

import IORedis from 'ioredis';

import { renvoyerScriptRefuse } from 'src/engine/core-modules/redis-client/renvoyer-script-refuse.util';

const REFUS = "-READONLY You can't write against a read only replica.\r\n";

// Un Redis réduit à une prise : la première connexion est l'ancien maître, les suivantes le nouveau.
const ouvrirBascule = async () => {
  const recues: { connexion: number; commande: string }[] = [];
  const prises = new Set<Socket>();
  let connexions = 0;

  const serveur: Server = createServer((prise) => {
    const connexion = ++connexions;

    prises.add(prise);
    prise.on('error', () => undefined);
    prise.on('data', (donnees) => {
      for (const [, commande] of donnees
        .toString()
        .matchAll(/\*\d+\r\n\$\d+\r\n([a-z]+)\r\n/gi)) {
        const nom = commande.toLowerCase();

        recues.push({ connexion, commande: nom });
        if (nom === 'info') {
          prise.write('$9\r\nloading:0\r\n');
        } else if (['eval', 'evalsha', 'set'].includes(nom)) {
          prise.write(connexion === 1 ? REFUS : '+OK\r\n');
        } else {
          prise.write('+OK\r\n');
        }
      }
    });
  });

  await new Promise<void>((pret) => serveur.listen(0, '127.0.0.1', pret));

  return {
    port: (serveur.address() as AddressInfo).port,
    passages: (nom: string) =>
      recues.filter(({ commande }) => commande === nom).map((r) => r.connexion),
    fermer: async () => {
      prises.forEach((prise) => prise.destroy());
      await new Promise((fini) => serveur.close(fini));
    },
  };
};

describe('client Redis des files pendant un passage de main', () => {
  // Horloges figées dans tout le projet : le vrai client ne se connecterait jamais.
  beforeEach(() => jest.useRealTimers());

  const jouer = async (
    essai: (client: IORedis) => Promise<unknown>,
    options: { sansRenvoi?: boolean } = {},
  ) => {
    const redis = await ouvrirBascule();
    const client = new IORedis(redis.port, '127.0.0.1', {
      maxRetriesPerRequest: null,
      reconnectOnError: options.sansRenvoi ? null : renvoyerScriptRefuse,
    });

    client.on('error', () => undefined);
    try {
      return {
        resultat: await essai(client).catch((erreur: Error) => erreur.message),
        passages: redis.passages,
      };
    } finally {
      client.disconnect();
      await redis.fermer();
    }
  };

  it('un script refusé est renvoyé une fois au nouveau maître', async () => {
    const { resultat, passages } = await jouer((c) =>
      c.evalsha('abc', 1, 'cle'),
    );

    expect(resultat).toBe('OK');
    expect(passages('evalsha')).toEqual([1, 2]);
  });

  it('une mise en file groupée passe en entier', async () => {
    const { resultat } = await jouer((c) =>
      c.pipeline().evalsha('abc', 1, 'a').evalsha('abc', 1, 'b').exec(),
    );

    expect(resultat).toEqual([
      [null, 'OK'],
      [null, 'OK'],
    ]);
  });

  it('sans ce réglage, la tâche est perdue', async () => {
    const { resultat } = await jouer((c) => c.evalsha('abc', 1, 'cle'), {
      sansRenvoi: true,
    });

    expect(resultat).toMatch(/^READONLY/);
  });

  it('une commande simple garde son erreur', async () => {
    const { resultat, passages } = await jouer((c) => c.set('cle', 'x'));

    expect(resultat).toMatch(/^READONLY/);
    expect(passages('set')).toEqual([1]);
  });
});
