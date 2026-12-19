import { VeridianHubOidcModule } from 'src/engine/core-modules/veridian-hub-oidc/veridian-hub-oidc.module';
import { Module } from '@nestjs/common';

import { VeridianCspModule } from 'src/engine/core-modules/veridian-csp/veridian-csp.module';
import { VeridianGmailEnvoiModule } from 'src/engine/core-modules/veridian-gmail-envoi/veridian-gmail-envoi.module';
import { VeridianEmpruntModule } from 'src/engine/core-modules/veridian-emprunt/veridian-emprunt.module';
import { VeridianDelegationModule } from 'src/engine/core-modules/veridian-delegation/veridian-delegation.module';
import { VeridianHubMcpModule } from 'src/engine/core-modules/veridian-hub-mcp/veridian-hub-mcp.module';
import { VeridianHubSsoModule } from 'src/engine/core-modules/veridian-hub-sso/veridian-hub-sso.module';
import { VeridianIaModule } from 'src/engine/core-modules/veridian-ia/veridian-ia.module';
import { VeridianOauthModule } from 'src/engine/core-modules/veridian-oauth/veridian-oauth.module';
import { VeridianPgModule } from 'src/engine/core-modules/veridian-pg/veridian-pg.module';

@Module({
  imports: [
    VeridianHubSsoModule,
    VeridianHubOidcModule,
    VeridianHubMcpModule,
    VeridianPgModule,
    VeridianIaModule,
    VeridianDelegationModule,
    VeridianOauthModule,
    VeridianCspModule,
    VeridianEmpruntModule,
    VeridianGmailEnvoiModule,
  ],
})
export class VeridianModule {}
