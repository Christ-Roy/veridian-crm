import { ConnectedAccountProvider } from 'twenty-shared/types';

// Google donne 6 000 unités par minute et par boîte, et compte 60 unités par mail lu en entier (tarif de mai 2026) : 100 mails
// par minute au plus. L'import joue un lot par minute ; le lot natif de 400 était refusé à chaque essai, sans jamais un mail
// lu (28/12/2026). 90 laissent la place aux autres lectures (historique, dossiers, alias).
export const LOT_GMAIL = 90;

export const tailleDuLot = (
  provider: ConnectedAccountProvider,
  lotNatif: number,
): number =>
  provider === ConnectedAccountProvider.GOOGLE
    ? Math.min(lotNatif, LOT_GMAIL)
    : lotNatif;
