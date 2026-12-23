// Connexion par le fournisseur OIDC du Hub (VER-275, OIDC-FOURNISSEUR.md). Chemins et noms de cookies figés :
// les clients inscrits au Hub (crm, crm-staging) portent ces adresses exactes.
export const HUB_OIDC_START_PATH = '/auth/hub/connexion';
export const HUB_OIDC_RETURN_PATH = '/auth/hub/retour';
export const HUB_OIDC_END_PATH = '/auth/hub/deconnexion';
export const HUB_OIDC_BACKCHANNEL_PATH = '/auth/hub/deconnexion-canal';

export const HUB_OIDC_SCOPE = 'openid email profile veridian';
export const HUB_OIDC_LOGOUT_EVENT =
  'http://schemas.openid.net/event/backchannel-logout';

export const HUB_OIDC_TRANSACTION_COOKIE = 'veridian_hub_oidc_tx';
export const HUB_OIDC_ID_TOKEN_COOKIE = 'veridian_hub_oidc_idt';
export const HUB_OIDC_TRANSACTION_TTL_S = 600;
export const HUB_OIDC_ID_TOKEN_COOKIE_TTL_S = 30 * 24 * 60 * 60;

// Compte sans espace : un seul passage par le rebond du Hub, qui crée l'espace à la première ouverture (bounce/complete).
// Le cookie empêche la boucle si le Hub n'en crée pas (salarié, adresse non prouvée).
export const HUB_OIDC_NO_SPACE_COOKIE = 'veridian_hub_oidc_sans_espace';
export const HUB_OIDC_NO_SPACE_COOKIE_TTL_S = 120;

// Un logout_token vaut au plus cinq minutes ; une horloge en avance d'une minute reste acceptée.
export const HUB_OIDC_LOGOUT_MAX_AGE_S = 300;
export const HUB_OIDC_LOGOUT_CLOCK_SKEW_S = 60;
export const HUB_OIDC_LOGOUT_JTI_TTL_MS = 10 * 60 * 1000;
