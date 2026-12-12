// CONTRAT-HUB §6bis.8.3 (emprunt, VER-263) : `emprunt` absent = entrée ordinaire ; présent, il doit être lisible et futur.
export type HubEmprunt = { id: string; par: string; expireLe: Date };

const CHAMP_MAX = 200;

const isChamp = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= CHAMP_MAX;

export const parseHubEmprunt = (
  emprunt: unknown,
  now: Date = new Date(),
): HubEmprunt | 'absent' | 'invalide' => {
  if (emprunt === undefined || emprunt === null) {
    return 'absent';
  }

  const candidat = emprunt as Record<string, unknown>;
  const expireLe =
    typeof candidat.expire_le === 'string' ? new Date(candidat.expire_le) : null;

  if (
    typeof emprunt !== 'object' ||
    !isChamp(candidat.id) ||
    !isChamp(candidat.par) ||
    !expireLe ||
    Number.isNaN(expireLe.getTime()) ||
    expireLe.getTime() <= now.getTime()
  ) {
    return 'invalide';
  }

  return { id: candidat.id, par: candidat.par, expireLe };
};

// Rebond coupé (CRM passé en OIDC, §6bis.8.3) : seule l'entrée par emprunt passe encore par issue-magic-link.
export const isRebondCoupe = (env: NodeJS.ProcessEnv): boolean =>
  env.VERIDIAN_REBOND_COUPE === 'true';
