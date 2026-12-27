// VER-300 : le CRM fait partie des offres payantes du Hub, seul juge du droit. La création d'un espace neuf porte son motif ;
// un espace déjà créé, ses membres et ses clés ne passent jamais ici.
export const MOTIFS_ACCES_CRM = ['achat', 'essai', 'offert', 'historique'] as const;

export type MotifAccesCrm = (typeof MOTIFS_ACCES_CRM)[number];

export const isMotifAccesCrm = (valeur: unknown): valeur is MotifAccesCrm =>
  (MOTIFS_ACCES_CRM as readonly unknown[]).includes(valeur);

export const isAccesCrmExige = (env: NodeJS.ProcessEnv): boolean =>
  env.VERIDIAN_CRM_ACCES_EXIGE?.trim().toLowerCase() === 'true';
