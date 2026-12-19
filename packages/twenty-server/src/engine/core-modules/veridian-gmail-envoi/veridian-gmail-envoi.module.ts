import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { KeyValuePairEntity } from 'src/engine/core-modules/key-value-pair/key-value-pair.entity';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { VeridianGmailEnvoiController, VeridianGmailRetourController } from 'src/engine/core-modules/veridian-gmail-envoi/controllers/veridian-gmail-envoi.controller';
import { HubGmailClient } from 'src/engine/core-modules/veridian-gmail-envoi/services/hub-gmail.client';
import { VeridianHubBoitesService } from 'src/engine/core-modules/veridian-gmail-envoi/services/veridian-hub-boites.service';
import { VeridianHubGmailOutboundService } from 'src/engine/core-modules/veridian-gmail-envoi/services/veridian-hub-gmail-outbound.service';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';

@Module({
  imports: [TypeOrmModule.forFeature([KeyValuePairEntity, UserWorkspaceEntity, ConnectedAccountEntity])],
  controllers: [VeridianGmailEnvoiController, VeridianGmailRetourController],
  providers: [HubGmailClient, VeridianHubBoitesService, VeridianHubGmailOutboundService],
  exports: [VeridianHubGmailOutboundService, VeridianHubBoitesService],
})
export class VeridianGmailEnvoiModule {}
