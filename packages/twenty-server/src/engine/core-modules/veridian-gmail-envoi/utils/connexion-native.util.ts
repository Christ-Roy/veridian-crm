import {
  MessageChannelSyncStage,
  MessageChannelSyncStatus,
  MessageChannelVisibility,
} from 'twenty-shared/types';
import { type EntityManager } from 'typeorm';

import { estBoiteHub } from 'src/engine/core-modules/veridian-gmail-envoi/utils/boite-hub.util';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';
import { MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';

type Compte = { externalAccountId?: string | null };

// Une personne qui connecte sa boîte par Google (lecture, agenda, envoi) reprend le compte d'envoi que le Hub avait posé à
// la même adresse, au lieu d'en ouvrir un second : la boîte du Hub d'abord, sinon son compte Google d'avant.
export const compteAReconnecter = <T extends Compte>(comptes: T[]): T | null =>
  comptes.find(estBoiteHub) ?? comptes[0] ?? null;

// La boîte du Hub devient native : l'envoi passe par l'API Gmail avec les jetons de la personne, et son canal, jamais lu
// jusque-là, prend les réglages d'une connexion neuve (contenu privé par défaut, en attente du choix de la personne).
export const rendreNative = async ({
  workspaceId,
  connectedAccountId,
  messageVisibility,
  skipMessageChannelConfiguration,
  transactionManager,
}: {
  workspaceId: string;
  connectedAccountId: string;
  messageVisibility: MessageChannelVisibility | undefined;
  skipMessageChannelConfiguration: boolean | undefined;
  transactionManager: EntityManager;
}): Promise<void> => {
  await transactionManager
    .getRepository(ConnectedAccountEntity)
    .update({ id: connectedAccountId, workspaceId }, { externalAccountId: null });
  await transactionManager.getRepository(MessageChannelEntity).update(
    { connectedAccountId, workspaceId },
    {
      isSyncEnabled: true,
      isContactAutoCreationEnabled: true,
      visibility: messageVisibility || MessageChannelVisibility.METADATA,
      syncStage: skipMessageChannelConfiguration
        ? MessageChannelSyncStage.MESSAGE_LIST_FETCH_PENDING
        : MessageChannelSyncStage.PENDING_CONFIGURATION,
      syncStatus: skipMessageChannelConfiguration
        ? MessageChannelSyncStatus.ONGOING
        : MessageChannelSyncStatus.NOT_SYNCED,
    },
  );
};
