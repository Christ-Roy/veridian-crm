import { Module } from '@nestjs/common';

import { VeridianDelegationModule } from 'src/engine/core-modules/veridian-delegation/veridian-delegation.module';
import { VeridianHubSsoModule } from 'src/engine/core-modules/veridian-hub-sso/veridian-hub-sso.module';
import { VeridianHubOidcController } from 'src/engine/core-modules/veridian-hub-oidc/controllers/veridian-hub-oidc.controller';
import { VeridianHubOidcClientService } from 'src/engine/core-modules/veridian-hub-oidc/services/veridian-hub-oidc-client.service';
import { VeridianHubOidcSessionService } from 'src/engine/core-modules/veridian-hub-oidc/services/veridian-hub-oidc-session.service';

// Connexion par le fournisseur OIDC du Hub (VER-275). Réutilise les services du rebond, sans les recopier.
@Module({
  imports: [VeridianHubSsoModule, VeridianDelegationModule],
  controllers: [VeridianHubOidcController],
  providers: [VeridianHubOidcClientService, VeridianHubOidcSessionService],
})
export class VeridianHubOidcModule {}
