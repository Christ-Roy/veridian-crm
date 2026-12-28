import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import {
  ajouterAvecCopieConfirmee,
  DUREE_MAX_CONFIRMATION_MS,
  lireCopiesExigees,
} from 'src/engine/core-modules/message-queue/utils/ajouter-avec-copie-confirmee.util';

// Un Redis réduit à ce qui compte : un maître, sa copie, une bascule qui perd ce qui n'est pas copié.
const fauxRedis = () => {
  const ecoutes: (() => void)[] = [];
  let maitre = new Set<string>();
  let copie = new Set<string>();
  let copieEnRetard = false;
  let basculerAvantAttente = false;

  return {
    ecritures: [] as string[],
    taches: () => [...maitre],
    retarder: (oui: boolean) => (copieEnRetard = oui),
    basculerAuProchainWait: () => (basculerAvantAttente = true),
    ajouter(id: string) {
      this.ecritures.push(id);
      maitre.add(id);

      return Promise.resolve({ id });
    },
    client: {
      on: (_: 'close', ecoute: () => void) => ecoutes.push(ecoute),
      wait: jest.fn(async () => {
        if (basculerAvantAttente) {
          // ioredis renvoie la commande au nouveau maître, qui répond « 1 copie » pour une connexion sans écriture.
          basculerAvantAttente = false;
          maitre = new Set(copie);
          ecoutes.forEach((ecoute) => ecoute());

          return 1;
        }
        if (copieEnRetard) {
          return 0;
        }
        copie = new Set(maitre);

        return 1;
      }),
    },
  };
};

describe('mise en file avec copie confirmée', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const jouer = async (redis: ReturnType<typeof fauxRedis>, ms = 3_000) => {
    const signaler = jest.fn();
    const promesse = ajouterAvecCopieConfirmee({
      client: redis.client,
      copies: 1,
      ajouter: () => redis.ajouter('tache-1'),
      signaler,
    });

    await jest.advanceTimersByTimeAsync(ms);

    return { resultat: await promesse, signaler };
  };

  it('copie faite : une seule écriture, rien à signaler', async () => {
    const redis = fauxRedis();
    const { resultat, signaler } = await jouer(redis);

    expect(resultat).toEqual({ id: 'tache-1' });
    expect(redis.ecritures).toEqual(['tache-1']);
    expect(signaler).not.toHaveBeenCalled();
  });

  it('maître perdu avant la copie : la tâche est remise sous le même identifiant, malgré un WAIT rassurant', async () => {
    const redis = fauxRedis();

    redis.basculerAuProchainWait();
    const { signaler } = await jouer(redis);

    expect(redis.taches()).toEqual(['tache-1']);
    expect(redis.ecritures).toEqual(['tache-1', 'tache-1']);
    expect(signaler).toHaveBeenCalledWith('remise', 2);
  });

  it('copie qui ne vient jamais : la requête se termine, la tâche est comptée non confirmée', async () => {
    const redis = fauxRedis();

    redis.retarder(true);
    const { resultat, signaler } = await jouer(redis, DUREE_MAX_CONFIRMATION_MS + 1_000);

    expect(resultat).toEqual({ id: 'tache-1' });
    expect(new Set(redis.ecritures)).toEqual(new Set(['tache-1']));
    expect(signaler).toHaveBeenCalledWith('non_confirmee', expect.any(Number));
  });

  it('inactif sans réglage, et jamais sur les tâches planifiées', () => {
    const avec = { VERIDIAN_REDIS_COPIES: '1' } as NodeJS.ProcessEnv;

    expect(lireCopiesExigees(MessageQueue.webhookQueue, {} as NodeJS.ProcessEnv)).toBe(0);
    expect(lireCopiesExigees(MessageQueue.webhookQueue, avec)).toBe(1);
    expect(lireCopiesExigees(MessageQueue.emailQueue, avec)).toBe(1);
    expect(lireCopiesExigees(MessageQueue.cronQueue, avec)).toBe(0);
  });
});
