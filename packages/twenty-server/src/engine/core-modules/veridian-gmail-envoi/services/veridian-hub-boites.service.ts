import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { IsNull, Like, type Repository } from 'typeorm';
import { ConnectedAccountProvider } from 'twenty-shared/types';

import { KeyValuePairEntity } from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { HubGmailClient, HubGmailErreur } from 'src/engine/core-modules/veridian-gmail-envoi/services/hub-gmail.client';
import {
  PREFIXE_BOITE_HUB,
  SCOPE_GMAIL_SEND,
} from 'src/engine/core-modules/veridian-gmail-envoi/utils/boite-hub.util';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';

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

  // Les boîtes du Hub deviennent les comptes d'envoi natifs de la personne dans CET espace : une créée, une mise à jour,
  // une partie au Hub est retirée. Aucune n'a de canal de synchronisation : rien ne lit, rien ne rafraîchit de jeton.
  async synchroniser({ userId, userWorkspaceId, workspaceId }: { userId: string; userWorkspaceId: string; workspaceId: string }): Promise<EtatBoites> {
    const hub = this.hub.hubBase();

    if (!this.hub.config()) return { configure: false, hub, limite: null, boites: [] };
    const { comptes, limite } = await this.hub.comptes(await this.hubUserIdDe(userId));
    const existants = await this.connectedAccountRepository.find({
      where: { workspaceId, userWorkspaceId, externalAccountId: Like(`${PREFIXE_BOITE_HUB}%`) },
    });
    const vus = new Set<string>();

    for (const c of comptes) {
      const externalAccountId = `${PREFIXE_BOITE_HUB}${c.account_id}`;
      const existant = existants.find((e) => e.externalAccountId === externalAccountId);

      vus.add(externalAccountId);
      const champs = { handle: c.email, provider: ConnectedAccountProvider.GOOGLE, scopes: [SCOPE_GMAIL_SEND], archivedAt: null };

      if (existant) {
        await this.connectedAccountRepository.update({ id: existant.id, workspaceId }, champs);
      } else {
        await this.connectedAccountRepository.save(
          this.connectedAccountRepository.create({ ...champs, workspaceId, userWorkspaceId, externalAccountId, scope: 'USER' }),
        );
      }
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
