import { Injectable, Logger } from '@nestjs/common';

import { randomUUID } from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer';

import { workspaceAuthContextStorage } from 'src/engine/core-modules/auth/storage/workspace-auth-context.storage';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { HubGmailClient, HubGmailErreur } from 'src/engine/core-modules/veridian-gmail-envoi/services/hub-gmail.client';
import { VeridianHubBoitesService } from 'src/engine/core-modules/veridian-gmail-envoi/services/veridian-hub-boites.service';
import { idBoiteHub } from 'src/engine/core-modules/veridian-gmail-envoi/utils/boite-hub.util';
import { messageIdEnvoi } from 'src/engine/core-modules/veridian-gmail-envoi/utils/rattacher-envois.util';
import { VeridianGmailException } from 'src/engine/core-modules/veridian-gmail-envoi/veridian-gmail.exception';
import { type ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';
import { type SendMessageInput } from 'src/modules/messaging/message-outbound-manager/types/send-message-input.type';
import { type SendMessageResult } from 'src/modules/messaging/message-outbound-manager/types/send-message-result.type';
import { formatMessageFromHeader } from 'src/modules/messaging/message-outbound-manager/utils/format-message-from-header.util';
import { toMailComposerOptions } from 'src/modules/messaging/message-outbound-manager/utils/to-mail-composer-options.util';

// Fusible contre l'envoi en masse : un message s'écrit et se valide à la main dans le compositeur ; 20 envois par 10 minutes
// et par personne suffisent largement (par copie du serveur ; le plafond Gmail journalier, lui, est tenu par le Hub).
export const FUSIBLE_ENVOIS = 20;
export const FUSIBLE_FENETRE_MS = 10 * 60_000;

// Seule la personne propriétaire de la boîte, dans sa propre session, envoie : ni workflow, ni agent, ni clé API, ni emprunt.
// Chaque message est écrit et validé à la main (VER-296, aucun envoi en masse depuis la boîte de quelqu'un).
export const envoiManuelParLaProprietaire = (ctx: WorkspaceAuthContext | undefined, userWorkspaceId: string): boolean =>
  ctx?.type === 'user' &&
  ctx.userSessionVariant === 'standard' &&
  ctx.userWorkspaceId === userWorkspaceId &&
  !ctx.agentId &&
  !ctx.application &&
  !ctx.aiRunScope;

// Le MIME est celui du compositeur natif (mêmes options que le pilote Gmail de Twenty) ; seul le transport change.
@Injectable()
export class VeridianHubGmailOutboundService {
  private readonly logger = new Logger(VeridianHubGmailOutboundService.name);
  private readonly envois = new Map<string, number[]>();

  constructor(
    private readonly hub: HubGmailClient,
    private readonly boites: VeridianHubBoitesService,
  ) {}

  maintenant: () => number = () => Date.now();

  private fusible(cle: string) {
    const t = this.maintenant();
    const recents = (this.envois.get(cle) ?? []).filter((x) => t - x < FUSIBLE_FENETRE_MS);

    if (recents.length >= FUSIBLE_ENVOIS) throw new VeridianGmailException('trop_d_envois', 429);
    recents.push(t);
    this.envois.set(cle, recents);
  }

  async sendMessage(input: SendMessageInput, compte: ConnectedAccountEntity): Promise<SendMessageResult> {
    const accountId = idBoiteHub(compte);

    if (!accountId) throw new VeridianGmailException('non_relie', 404);
    if (!envoiManuelParLaProprietaire(workspaceAuthContextStorage.getStore(), compte.userWorkspaceId)) {
      throw new VeridianGmailException('envoi_manuel_seul', 403);
    }
    try {
      const { hubUserId, user } = await this.boites.personneDeUserWorkspace(compte.userWorkspaceId);
      const nom = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
      const from = formatMessageFromHeader({ fromEmail: compte.handle, fromName: nom || undefined });
      // Gmail réécrit le Message-ID : la clé d'envoi, en en-tête, permet de reconnaître ce mail quand une boîte le réimporte.
      const cle = randomUUID();
      const compile = new MailComposer({ ...toMailComposerOptions(from, input), headers: { 'X-Veridian-Envoi': cle } }).compile();

      compile.keepBcc = true;
      const mime = await compile.build();

      this.fusible(compte.userWorkspaceId);
      const r = await this.hub.envoyer({ hubUserId, accountId, mime, idempotencyKey: cle });

      this.logger.log(JSON.stringify({ tag: '[veridian-gmail][envoi]', replay: r.idempotent_replay }));

      return { headerMessageId: messageIdEnvoi(cle), messageExternalId: r.message_id || undefined };
    } catch (e) {
      if (e instanceof HubGmailErreur) throw new VeridianGmailException(e.code, e.statut);
      throw e;
    }
  }
}
