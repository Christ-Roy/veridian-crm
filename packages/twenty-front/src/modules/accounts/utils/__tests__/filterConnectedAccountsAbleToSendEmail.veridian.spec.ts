import { ConnectedAccountProvider } from 'twenty-shared/types';

import { filterConnectedAccountsAbleToSendEmail } from '@/accounts/utils/filterConnectedAccountsAbleToSendEmail';
import { findFirstConnectedAccountAbleToSendEmail } from '@/accounts/utils/findFirstConnectedAccountAbleToSendEmail';

// 19/12/2026 : un compte Google archivé (jetons morts) s'offrait encore comme expéditeur, en double de la même boîte en IMAP.
describe('Un compte archivé ne s’offre pas comme expéditeur (Veridian)', () => {
  const archive = { id: 'archive', provider: ConnectedAccountProvider.GOOGLE, archivedAt: '2026-12-19T19:00:00.000Z' };
  const actif = { id: 'actif', provider: ConnectedAccountProvider.GOOGLE, archivedAt: null };

  it('filtre l’archivé, garde l’actif', () => {
    expect(filterConnectedAccountsAbleToSendEmail([archive, actif])).toEqual([actif]);
  });

  it('le premier expéditeur proposé n’est jamais un archivé', () => {
    expect(findFirstConnectedAccountAbleToSendEmail([archive, actif])).toBe(actif);
    expect(findFirstConnectedAccountAbleToSendEmail([archive])).toBeNull();
  });
});
