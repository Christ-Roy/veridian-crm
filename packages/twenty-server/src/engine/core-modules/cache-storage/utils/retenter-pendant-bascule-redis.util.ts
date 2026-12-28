// Veridian : pendant la bascule d'un Redis à plusieurs serveurs, node-redis rejette les commandes déjà parties quand la
// connexion tombe, et la requête de l'utilisateur finit en erreur. On retente quelques secondes les seules commandes qui
// donnent le même état jouées une ou deux fois ; compteurs, sPop, verrous (NX) et scripts gardent leur erreur.
const COMMANDES_REJOUABLES = [
  'get',
  'mGet',
  'set',
  'setEx',
  'pSetEx',
  'del',
  'unlink',
  'exists',
  'expire',
  'hSet',
  'hDel',
  'hVals',
  'sAdd',
  'sRem',
  'sCard',
  'sMembers',
  'zAdd',
  'zRem',
] as const;

const COUPURE =
  /socket closed|connection is closed|disconnects client|econnreset|econnrefused|epipe|^(readonly|noreplicas|masterdown|loading|clusterdown)\b/i;

// Une bascule bloque les écritures jusqu'à 15,7 s (préprod, 28/12/2026).
export const DUREE_MAX_REPRISE_REDIS_MS = 25_000;
const PAUSE_INITIALE_MS = 100;
const PAUSE_MAX_MS = 1_000;

export const estCoupureRedis = (erreur: unknown): boolean =>
  erreur instanceof Error &&
  (COUPURE.test(erreur.message) ||
    /^(SocketClosedUnexpectedlyError|DisconnectsClientError)$/.test(
      erreur.constructor.name,
    ));

const estVerrou = (args: unknown[]): boolean =>
  args.some(
    (arg) =>
      typeof arg === 'object' &&
      arg !== null &&
      ('NX' in arg || 'XX' in arg || 'GET' in arg),
  );

type Commande = (...args: unknown[]) => Promise<unknown>;

export const rejouerSiCoupureRedis = async <T>(
  jouer: () => Promise<T>,
): Promise<T> => {
  const debut = Date.now();
  let pause = PAUSE_INITIALE_MS;

  for (;;) {
    try {
      return await jouer();
    } catch (erreur) {
      if (
        !estCoupureRedis(erreur) ||
        Date.now() - debut + pause > DUREE_MAX_REPRISE_REDIS_MS
      ) {
        throw erreur;
      }

      await new Promise((resolve) => setTimeout(resolve, pause));
      pause = Math.min(pause * 2, PAUSE_MAX_MS);
    }
  }
};

export const retenterPendantBasculeRedis = <T extends object>(client: T): T => {
  const commandes = client as Record<string, unknown>;

  for (const nom of COMMANDES_REJOUABLES) {
    const origine = commandes[nom];

    if (typeof origine !== 'function') {
      continue;
    }

    const jouer = origine.bind(client) as Commande;

    commandes[nom] = (...args: unknown[]) =>
      estVerrou(args)
        ? jouer(...args)
        : rejouerSiCoupureRedis(() => jouer(...args));
  }

  return client;
};
