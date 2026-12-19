import { createHash } from 'node:crypto';

// Page où le Hub renvoie la fenêtre « Connecter Gmail » (CONTRAT-MAIL §4.1 : retour vers crm.app / crm.staging, ?mail_status=).
// Elle prévient la page du CRM qui l'a ouverte, puis se ferme. Le statut seul circule, aucune donnée de compte.
export const STATUTS_RETOUR = ['connected', 'limit_reached', 'deja_relie', 'denied', 'invalid_state', 'oauth_failed', 'email_mismatch', 'expired'];

const SCRIPT =
  "(function(){var s=new URLSearchParams(location.search).get('mail_status')||'';" +
  "try{if(window.opener){window.opener.postMessage({veridianGmail:s},'*');}}catch(e){}" +
  'setTimeout(function(){window.close();},400);})();';

export const PAGE_RETOUR_CSP =
  `default-src 'none'; script-src 'sha256-${createHash('sha256').update(SCRIPT).digest('base64')}'; ` +
  "style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const MESSAGES: Record<string, string> = {
  connected: 'Boîte Gmail reliée. Cette fenêtre va se fermer.',
  limit_reached: 'Limite de boîtes atteinte pour votre offre.',
  deja_relie: 'Cette boîte est déjà reliée par une autre personne.',
  denied: 'Autorisation refusée chez Google.',
  expired: 'La demande a expiré avant votre accord chez Google. Relancez « Relier une boîte Gmail ».',
};

export const pageRetour = (statut: string | undefined): string => {
  const s = STATUTS_RETOUR.includes(statut ?? '') ? (statut as string) : 'oauth_failed';
  const texte = MESSAGES[s] ?? 'La connexion Gmail a échoué, réessayez.';

  return (
    '<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Veridian CRM : Gmail</title>' +
    '<style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;color:#333}</style>' +
    `</head><body><p>${texte}</p><script>${SCRIPT}</script></body></html>`
  );
};
