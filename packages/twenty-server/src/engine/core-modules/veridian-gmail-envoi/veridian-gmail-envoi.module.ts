import { Module } from '@nestjs/common';

import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { VeridianGmailEnvoiController, VeridianGmailRetourController } from 'src/engine/core-modules/veridian-gmail-envoi/controllers/veridian-gmail-envoi.controller';
import { VeridianGmailEnvoiCoeurModule } from 'src/engine/core-modules/veridian-gmail-envoi/veridian-gmail-envoi-coeur.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';

// JwtAuthGuard du contrôleur : AccessTokenService (TokenModule) et WorkspaceCacheStorageService, sinon le serveur ne démarre pas.
@Module({
  imports: [
    VeridianGmailEnvoiCoeurModule,
    TokenModule,
    WorkspaceCacheStorageModule,
  ],
  controllers: [VeridianGmailEnvoiController, VeridianGmailRetourController],
})
export class VeridianGmailEnvoiModule {}
