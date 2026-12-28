import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';

// Veridian : sur un Redis à plusieurs serveurs, un maître peut confirmer une tâche et mourir avant de l'avoir copiée. Constaté
// en préprod le 28/12/2026 : 2 webhooks sur 180 jamais partis, sans erreur. Pour les tâches que rien ne recrée, on attend la
// copie (WAIT) ; sans elle, ou si la connexion est tombée entre-temps, on remet la tâche sous le MÊME identifiant : Redis
// ignore une tâche qu'il connaît déjà, terminée comprise. Inactif sans VERIDIAN_REDIS_COPIES (Redis seul : WAIT ne vaut rien).
export const FILES_A_COPIE_CONFIRMEE: ReadonlySet<MessageQueue> = new Set([
  MessageQueue.webhookQueue,
  MessageQueue.emailQueue,
  MessageQueue.entityEventsToDbQueue,
  MessageQueue.workflowQueue,
]);

const ATTENTE_COPIE_MS = 200;
const PAUSE_MS = 400;
export const DUREE_MAX_CONFIRMATION_MS = 8_000;

export type ClientACopies = {
  wait: (copies: number, delaiMs: number) => Promise<number>;
  on: (evenement: 'close', ecoute: () => void) => unknown;
};

const coupuresParClient = new WeakMap<object, { nombre: number }>();

const suivreCoupures = (client: ClientACopies) => {
  const connu = coupuresParClient.get(client);

  if (connu) {
    return connu;
  }

  const suivi = { nombre: 0 };

  client.on('close', () => {
    suivi.nombre += 1;
  });
  coupuresParClient.set(client, suivi);

  return suivi;
};

export const lireCopiesExigees = (
  queueName: MessageQueue,
  env: NodeJS.ProcessEnv = process.env,
): number => {
  const copies = Number(env.VERIDIAN_REDIS_COPIES);

  return FILES_A_COPIE_CONFIRMEE.has(queueName) && Number.isInteger(copies)
    ? copies
    : 0;
};

// `ajouter` porte des identifiants de tâche fixés par l'appelant : le rejouer ne crée jamais une seconde tâche.
export const ajouterAvecCopieConfirmee = async <T>({
  client,
  copies,
  ajouter,
  signaler,
}: {
  client: ClientACopies;
  copies: number;
  ajouter: () => Promise<T>;
  signaler: (issue: 'remise' | 'non_confirmee', essais: number) => void;
}): Promise<T> => {
  const coupures = suivreCoupures(client);
  const fin = Date.now() + DUREE_MAX_CONFIRMATION_MS;

  const copiee = async (avant: number) => {
    const vues = await client.wait(copies, ATTENTE_COPIE_MS).catch(() => 0);

    return vues >= copies && coupures.nombre === avant;
  };

  let avant = coupures.nombre;
  const resultat = await ajouter();
  let essais = 1;

  while (!(await copiee(avant))) {
    if (Date.now() + PAUSE_MS > fin) {
      signaler('non_confirmee', essais);

      return resultat;
    }

    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    avant = coupures.nombre;
    essais += 1;
    await ajouter().catch(() => undefined);
  }

  if (essais > 1) {
    signaler('remise', essais);
  }

  return resultat;
};
