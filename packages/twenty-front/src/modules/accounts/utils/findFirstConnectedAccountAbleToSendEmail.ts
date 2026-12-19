import {
  type ConnectedAccountEmailFields,
  EmailOperation,
} from 'twenty-shared/types';
import { canConnectedAccountPerformEmailOperation, isDefined } from 'twenty-shared/utils';

export const findFirstConnectedAccountAbleToSendEmail = <
  TConnectedAccount extends ConnectedAccountEmailFields,
>(
  connectedAccounts: TConnectedAccount[],
): TConnectedAccount | null =>
  connectedAccounts.find((connectedAccount) =>
    // Veridian (19/12/2026) : un compte archivé (déconnecté) n'envoie plus, le serveur le refuse ; il ne s'offre pas comme expéditeur.
    !isDefined((connectedAccount as { archivedAt?: string | null }).archivedAt) &&
    canConnectedAccountPerformEmailOperation({
      connectedAccount,
      operation: EmailOperation.SEND,
    }),
  ) ?? null;
