import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { KeyValuePairEntity } from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { HubGmailClient } from 'src/engine/core-modules/veridian-gmail-envoi/services/hub-gmail.client';
import { VeridianHubBoitesService } from 'src/engine/core-modules/veridian-gmail-envoi/services/veridian-hub-boites.service';
import { VeridianHubGmailOutboundService } from 'src/engine/core-modules/veridian-gmail-envoi/services/veridian-hub-gmail-outbound.service';
import { MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';

// Services seuls, sans contrôleur ni garde : importé par l'envoi natif et les comptes connectés sans y tirer l'authentification.
@Module({
  imports: [TypeOrmModule.forFeature([KeyValuePairEntity, UserWorkspaceEntity, ConnectedAccountEntity, MessageChannelEntity])],
  providers: [HubGmailClient, VeridianHubBoitesService, VeridianHubGmailOutboundService],
  exports: [HubGmailClient, VeridianHubBoitesService, VeridianHubGmailOutboundService],
})
export class VeridianGmailEnvoiCoeurModule {}
