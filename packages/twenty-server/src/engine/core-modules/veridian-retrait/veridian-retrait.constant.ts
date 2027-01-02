import { type RetraitDemande } from 'src/engine/core-modules/veridian-retrait/types/retrait.type';

// Parente, 02/01/2027 : un espace supprimé autrement que par la personne elle-même reste récupérable au moins 30 jours.
// Rien ne l'efface ensuite tout seul : ce serait perdre pour de bon les données d'un client, une décision de Robert.
export const RETRAIT_DELAI_MS = 30 * 24 * 60 * 60 * 1000;

const RETRAIT_KEY_PREFIX = 'veridian.hub_tenant_retire:';

export const retraitKey = (tenantId: string, workspaceId: string) =>
  `${RETRAIT_KEY_PREFIX}${tenantId}:${workspaceId}`;

export const retraitKeyPattern = (tenantId: string) =>
  `${RETRAIT_KEY_PREFIX}${tenantId}:%`;

const CAUSES = ['compte_efface', 'compte_epreuve', 'espace_supprime'];

// CONTRAT-HUB §5.8.7. Corps vide : effacement immédiat, comme avant le signal. Tout autre corps inattendu est refusé,
// jamais deviné : se tromper de sens efface un client ou garde ce qu'une personne a demandé d'effacer.
export const readRetraitDemande = (
  body: unknown,
): RetraitDemande | 'invalide' => {
  if (body === undefined || body === null) {
    return { effacement: 'immediat', cause: null, hubUserId: null };
  }

  if (typeof body !== 'object' || Array.isArray(body)) {
    return 'invalide';
  }

  if (Object.keys(body).length === 0) {
    return { effacement: 'immediat', cause: null, hubUserId: null };
  }

  const {
    effacement,
    cause,
    hub_user_id: hubUserId,
  } = body as Record<string, unknown>;

  if (effacement !== 'immediat' && effacement !== 'differe') {
    return 'invalide';
  }

  return {
    effacement,
    cause: typeof cause === 'string' && CAUSES.includes(cause) ? cause : null,
    hubUserId: typeof hubUserId === 'string' ? hubUserId : null,
  };
};
