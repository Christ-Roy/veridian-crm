// Veridian : quand un maître Redis passe la main proprement, il refuse les écritures en READONLY. Sans renvoi, la mise en file
// échoue après l'enregistrement de la fiche : webhook et historique perdus, sans erreur visible (préprod, 28/12/2026).
// Un script refusé n'a rien écrit : on se reconnecte et on le renvoie. Limité aux scripts : une commande simple refusée dans un
// MULTI serait renvoyée hors de sa transaction.
export const renvoyerScriptRefuse = (
  erreur: Error & { command?: { name: string } },
): false | 2 =>
  /^READONLY\b/.test(erreur.message) &&
  /^eval(sha)?$/i.test(erreur.command?.name ?? '')
    ? 2
    : false;
