import { ConnectedAccountProvider } from 'twenty-shared/types';

// Google donne 6 000 unités par minute et par boîte, et compte 60 unités par mail lu en entier (tarif de mai 2026) : le lot
// natif de 400 était refusé à chaque essai, sans jamais un mail lu (28/12/2026). L'import joue un lot par minute, mais un
// lot retardé tombe dans la même minute que le suivant : avec 90, un lot sur quatre était refusé. Deux lots de 45 passent
// ensemble (5 400), et un envoi de l'utilisateur (100 unités) garde sa place.
export const LOT_GMAIL = 45;

export const tailleDuLot = (
  provider: ConnectedAccountProvider,
  lotNatif: number,
): number =>
  provider === ConnectedAccountProvider.GOOGLE
    ? Math.min(lotNatif, LOT_GMAIL)
    : lotNatif;
