import { createHash } from 'crypto';

import { type WebhookJobData } from 'src/engine/metadata-modules/webhook/types/webhook-job-data.type';

// Veridian : un envoi peut être rejoué (arrêt du worker, bascule Redis). Nonce, horodatage et signature changent alors, et eventDate
// aussi si l'étape précédente est rejouée. Cet identifiant reste le même : le destinataire écarte le doublon. Il inclut
// lotEvenements, donc deux vrais événements au contenu identique restent distincts.
export const identifiantEvenementWebhook = (donnees: WebhookJobData): string => {
  const { secret: _secret, eventDate: _eventDate, ...evenement } = donnees;

  return createHash('sha256')
    .update(JSON.stringify(evenement))
    .digest('hex')
    .slice(0, 32);
};
