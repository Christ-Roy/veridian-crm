// CONTRAT-HUB §6bis.8.3 (emprunt, VER-263) : la marque d'une session ouverte par un emprunt du Hub.
// empruntId et par viennent du corps signé ; hubUserId est le client (son compte), jamais l'emprunteur.
export type VeridianEmpruntMarque = {
  empruntId: string;
  par: string;
  hubUserId: string;
  expireLe: string;
};
