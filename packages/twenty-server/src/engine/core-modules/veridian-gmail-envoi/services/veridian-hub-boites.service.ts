import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { IsNull, Like, type Repository } from 'typeorm';
import {
  ConnectedAccountProvider,
  MessageChannelPendingGroupEmailsAction,
  MessageChannelSyncStage,
  MessageChannelSyncStatus,
  MessageChannelType,
  MessageChannelVisibility,
} from 'twenty-shared/types';

import { KeyValuePairEntity } from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { HubGmailClient, HubGmailErreur } from 'src/engine/core-modules/veridian-gmail-envoi/services/hub-gmail.client';
import {
  PREFIXE_BOITE_HUB,
  SCOPE_GMAIL_SEND,
  idBoiteHub,
} from 'src/engine/core-modules/veridian-gmail-envoi/utils/boite-hub.util';
import { VeridianGmailException } from 'src/engine/core-modules/veridian-gmail-envoi/veridian-gmail.exception';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';
import { MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';

const CLE_HUB = 'veridian.hub_user:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type EtatBoites = {
  configure: boolean;
  hub: string | null;
  limite: number | null;
  boites: { email: string; account_id: string; needs_reauth: boolean }[];
};

@Injectable()
export class VeridianHubBoitesService {
  constructor(
    @InjectRepository(KeyValuePairEntity)
    private readonly keyValuePairRepository: Repository<KeyValuePairEntity>,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectRepository(ConnectedAccountEntity)
    private readonly connectedAccountRepository: Repository<ConnectedAccountEntity>,
    private readonly hub: HubGmailClient,
    @InjectRepository(MessageChannelEntity)
    private readonly messageChannelRepository: Repository<MessageChannelEntity>,
  ) {}

  // Le lien Hub du compte : posé à la connexion par le Hub (veridian-hub-sso), jamais déduit d'une adresse.
  async hubUserIdDe(userId: string): Promise<string> {
    const lien = await this.keyValuePairRepository.findOne({
      where: { userId, workspaceId: IsNull(), key: Like(`${CLE_HUB}%`) },
    });
    const id = lien?.key.slice(CLE_HUB.length);

    if (!id || !UUID.test(id)) throw new HubGmailErreur('compte_sans_hub', 409);

    return id;
  }

  async personneDeUserWorkspace(userWorkspaceId: string) {
    const uw = await this.userWorkspaceRepository.findOne({ where: { id: userWorkspaceId }, relations: { user: true } });

    if (!uw?.user) throw new HubGmailErreur('compte_sans_hub', 409);

    return { hubUserId: await this.hubUserIdDe(uw.userId), user: uw.user };
  }

  // Retirer une boîte dans Réglages → Comptes la révoque chez Google par le Hub (CONTRAT-MAIL §4.1, deconnecter). Échec : rien
  // n'est retiré du CRM, l'erreur s'affiche ; la boîte révoquée n'est plus listée par le Hub, la synchronisation ne la recrée pas.
  async revoquer(compte: { externalAccountId?: string | null; userWorkspaceId: string }): Promise<void> {
    const accountId = idBoiteHub(compte);

    if (!accountId) return;
    try {
      const { hubUserId } = await this.personneDeUserWorkspace(compte.userWorkspaceId);

      await this.hub.deconnecter(hubUserId, accountId);
    } catch (e) {
      if (e instanceof HubGmailErreur) throw new VeridianGmailException(e.code, e.statut);
      throw e;
    }
  }

  // Un canal SANS synchronisation (isSyncEnabled false, étape PENDING_CONFIGURATION, comme un IMAP non configuré) : il ne lit
  // jamais la boîte (gmail.send seul), il sert à l'envoi natif à garder le message envoyé dans la chronologie de la fiche
  // (fil, participants, date), comme pour une boîte Google native.
  private async assurerCanal({ workspaceId, connectedAccountId, handle }: { workspaceId: string; connectedAccountId: string; handle: string }) {
    const canal = await this.messageChannelRepository.findOne({ where: { workspaceId, connectedAccountId } });

    if (canal) {
      const ecart = canal.handle !== handle || canal.isSyncEnabled;

      if (ecart) await this.messageChannelRepository.update({ id: canal.id, workspaceId }, { handle, isSyncEnabled: false });

      return;
    }
    await this.messageChannelRepository.save(
      this.messageChannelRepository.create({
        workspaceId,
        connectedAccountId,
        handle,
        type: MessageChannelType.EMAIL,
        visibility: MessageChannelVisibility.SHARE_EVERYTHING,
        isSyncEnabled: false,
        syncStage: MessageChannelSyncStage.PENDING_CONFIGURATION,
        syncStatus: MessageChannelSyncStatus.NOT_SYNCED,
        isContactAutoCreationEnabled: false,
        pendingGroupEmailsAction: MessageChannelPendingGroupEmailsAction.NONE,
      }),
    );
  }

  // Les boîtes du Hub deviennent les comptes d'envoi natifs de la personne dans CET espace : une créée, une mise à jour,
  // une partie au Hub est retirée. Aucune n'a de canal de synchronisation : rien ne lit, rien ne rafraîchit de jeton.
  async synchroniser({ userId, userWorkspaceId, workspaceId }: { userId: string; userWorkspaceId: string; workspaceId: string }): Promise<EtatBoites> {
    const hub = this.hub.hubBase();

    if (!this.hub.config()) return { configure: false, hub, limite: null, boites: [] };
    const { comptes, limite } = await this.hub.comptes(await this.hubUserIdDe(userId));
    const existants = await this.connectedAccountRepository.find({
      where: { workspaceId, userWorkspaceId, externalAccountId: Like(`${PREFIXE_BOITE_HUB}%`) },
    });
    // Une boîte que la personne a connectée elle-même par Google (lue, avec ses jetons) envoie déjà : la reposer ferait un
    // second expéditeur à la même adresse. Déconnectée (archivée) ou retirée, elle redevient une boîte du Hub.
    const natives = new Set(
      (
        await this.connectedAccountRepository.find({
          where: { workspaceId, userWorkspaceId, provider: ConnectedAccountProvider.GOOGLE, externalAccountId: IsNull(), archivedAt: IsNull() },
        })
      ).map((n) => n.handle.toLowerCase()),
    );
    const vus = new Set<string>();

    for (const c of comptes) {
      const externalAccountId = `${PREFIXE_BOITE_HUB}${c.account_id}`;
      const existant = existants.find((e) => e.externalAccountId === externalAccountId);

      vus.add(externalAccountId);
      if (!existant && natives.has(c.email.toLowerCase())) continue;
      const champs = { handle: c.email, provider: ConnectedAccountProvider.GOOGLE, scopes: [SCOPE_GMAIL_SEND], archivedAt: null };

      let connectedAccountId: string;

      if (existant) {
        await this.connectedAccountRepository.update({ id: existant.id, workspaceId }, champs);
        connectedAccountId = existant.id;
      } else {
        const cree = await this.connectedAccountRepository.save(
          this.connectedAccountRepository.create({ ...champs, workspaceId, userWorkspaceId, externalAccountId, scope: 'USER' }),
        );

        connectedAccountId = cree.id;
      }
      await this.assurerCanal({ workspaceId, connectedAccountId, handle: c.email });
    }
    const partis = existants.filter((e) => !vus.has(e.externalAccountId ?? ''));

    for (const p of partis) await this.connectedAccountRepository.delete({ id: p.id, workspaceId });

    return {
      configure: true,
      hub,
      limite,
      boites: comptes.map((c) => ({ email: c.email, account_id: c.account_id, needs_reauth: c.needs_reauth === true })),
    };
  }
}
