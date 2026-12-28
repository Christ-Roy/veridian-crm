import {
  DUREE_MAX_REPRISE_REDIS_MS,
  estCoupureRedis,
  rejouerSiCoupureRedis,
  retenterPendantBasculeRedis,
} from 'src/engine/core-modules/cache-storage/utils/retenter-pendant-bascule-redis.util';

// Constaté en préprod le 28/12/2026, maître Redis supprimé : « Socket closed unexpectedly » rendu en 500 à l'utilisateur.
const coupure = () => new Error('Socket closed unexpectedly');

const client = (echecs: number, erreur = coupure) => {
  let restants = echecs;
  const jouer = (resultat: unknown) =>
    jest.fn(async (..._args: unknown[]) => {
      if (restants-- > 0) {
        throw erreur();
      }

      return resultat;
    });

  return { get: jouer('valeur'), set: jouer('OK'), incrBy: jouer(1), sPop: jouer(['a']) };
};

describe('commandes Redis pendant une bascule', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const resoudre = async <T>(promesse: Promise<T>, ms = 5_000) => {
    const suivie = promesse.then(
      (valeur) => ({ valeur }),
      (erreur: Error) => ({ erreur: erreur.message }),
    );

    await jest.advanceTimersByTimeAsync(ms);

    return suivie;
  };

  it('une lecture coupée est rejouée jusqu à la reconnexion', async () => {
    const c = client(3);
    const { get } = c;

    retenterPendantBasculeRedis(c);

    await expect(resoudre(c.get('cle'))).resolves.toEqual({ valeur: 'valeur' });
    expect(get).toHaveBeenCalledTimes(4);
  });

  it('un verrou (NX) n est jamais rejoué : il a pu être posé', async () => {
    const c = client(1);
    const { set } = c;

    retenterPendantBasculeRedis(c);

    await expect(resoudre(c.set('cle', '1', { NX: true, PX: 10 }))).resolves.toEqual({
      erreur: 'Socket closed unexpectedly',
    });
    expect(set).toHaveBeenCalledTimes(1);
  });

  it.each(['incrBy', 'sPop'] as const)('%s garde son erreur : rejoué, il changerait l état deux fois', async (nom) => {
    const c = client(1);
    const origine = c[nom];

    retenterPendantBasculeRedis(c);

    await expect(resoudre(c[nom]('cle', 1))).resolves.toEqual({ erreur: 'Socket closed unexpectedly' });
    expect(origine).toHaveBeenCalledTimes(1);
  });

  it('une autre erreur sort tout de suite', async () => {
    const c = client(1, () => new Error('WRONGTYPE Operation against a key'));
    const { get } = c;

    retenterPendantBasculeRedis(c);

    await expect(resoudre(c.get('cle'))).resolves.toEqual({ erreur: 'WRONGTYPE Operation against a key' });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('une coupure qui dure rend son erreur, la requête n attend pas sans fin', async () => {
    const jouer = jest.fn(async () => {
      throw coupure();
    });

    await expect(resoudre(rejouerSiCoupureRedis(jouer), DUREE_MAX_REPRISE_REDIS_MS + 1_000)).resolves.toEqual({
      erreur: 'Socket closed unexpectedly',
    });
  });

  it.each([
    'Socket closed unexpectedly',
    "READONLY You can't write against a read only replica.",
    'NOREPLICAS Not enough good replicas to write.',
    'read ECONNRESET',
  ])('reconnaît %s', (message) => {
    expect(estCoupureRedis(new Error(message))).toBe(true);
  });
});
