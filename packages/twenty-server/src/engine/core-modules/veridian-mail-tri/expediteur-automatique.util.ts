// Le natif écarte aussi info@, contact@, hello@, support@, service@, help@ et team@ : dans une petite entreprise française,
// cette adresse est le client lui-même, et ses réponses n'arrivaient jamais dans le CRM (parente, 28/12/2026). Seules les
// adresses de machine restent écartées ; les envois en masse le sont par leurs en-têtes (isBulkMail).
// La création automatique de contacts garde la liste native (isGroupEmail).
const ADRESSE_DE_MACHINE =
  /noreply|no-reply|do_not_reply|no\.reply|^(feedback|invites?|welcome|alerts|notifications?|news)@/;

export const estExpediteurAutomatique = (adresse: string): boolean =>
  ADRESSE_DE_MACHINE.test(adresse.toLowerCase());
