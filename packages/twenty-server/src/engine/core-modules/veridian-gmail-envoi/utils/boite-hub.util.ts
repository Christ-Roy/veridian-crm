// Une boîte Gmail reliée au Hub (VER-296) est un compte connecté Google SANS jeton : son externalAccountId porte l'identifiant
// du compte au Hub, et l'envoi passe par le Mail Gateway du Hub au lieu de l'API Gmail.
export const PREFIXE_BOITE_HUB = 'veridian-hub:';

export const SCOPE_GMAIL_SEND = 'https://www.googleapis.com/auth/gmail.send';

export const estBoiteHub = (compte: { externalAccountId?: string | null }): boolean =>
  typeof compte.externalAccountId === 'string' &&
  compte.externalAccountId.startsWith(PREFIXE_BOITE_HUB) &&
  compte.externalAccountId.length > PREFIXE_BOITE_HUB.length;

export const idBoiteHub = (compte: { externalAccountId?: string | null }): string | null =>
  estBoiteHub(compte) ? (compte.externalAccountId as string).slice(PREFIXE_BOITE_HUB.length) : null;
