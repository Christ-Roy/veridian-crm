import { Controller, Get, HttpException, Post, Query, Res, UseGuards } from '@nestjs/common';

import type { Response } from 'express';

import { ApiPath } from 'twenty-shared/types';

import { type UserEntity } from 'src/engine/core-modules/user/user.entity';
import { HubGmailErreur } from 'src/engine/core-modules/veridian-gmail-envoi/services/hub-gmail.client';
import { VeridianHubBoitesService } from 'src/engine/core-modules/veridian-gmail-envoi/services/veridian-hub-boites.service';
import type { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AuthUser } from 'src/engine/decorators/auth/auth-user.decorator';
import { AuthUserWorkspaceId } from 'src/engine/decorators/auth/auth-user-workspace-id.decorator';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { PublicEndpointGuard } from 'src/engine/guards/public-endpoint.guard';
import { PAGE_RETOUR_CSP, pageRetour } from 'src/engine/core-modules/veridian-gmail-envoi/utils/page-retour.util';
import { AccessPolicyGuard } from 'src/engine/guards/access-policy.guard';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { type AccessPolicy } from 'src/engine/guards/types/access-policy.type';

// Boîtes Gmail reliées au Hub (VER-296). Réservé à une vraie session : ni clé API, ni application, ni emprunt d'identité
// (le Hub refuse aussi l'assistance), car c'est la boîte de la personne qui envoie.
export const POLITIQUE_GMAIL_ENVOI: AccessPolicy = {
  authPrincipals: {
    userSession: { standard: true, impersonated: false, playground: false, workspaceAgnostic: false },
    apiKey: false,
    oauthClient: false,
    application: false,
  },
  requiredPermissionFlags: [],
};

@Controller(`${ApiPath.Rest}/veridian-gmail`)
@UseGuards(JwtAuthGuard, AccessPolicyGuard(POLITIQUE_GMAIL_ENVOI))
export class VeridianGmailEnvoiController {
  constructor(private readonly boites: VeridianHubBoitesService) {}

  // Appelé à l'ouverture du compositeur et au retour de la fenêtre « Connecter Gmail » du Hub.
  @Post('synchroniser')
  async synchroniser(
    @AuthUser() user: UserEntity,
    @AuthUserWorkspaceId() userWorkspaceId: string,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ) {
    try {
      return await this.boites.synchroniser({ userId: user.id, userWorkspaceId, workspaceId: workspace.id });
    } catch (e) {
      if (e instanceof HubGmailErreur) throw new HttpException({ erreur: e.code }, e.statut);
      throw e;
    }
  }
}

// Publique : la fenêtre du Hub y revient sans session CRM sur ce domaine ; elle ne lit ni n'écrit rien.
@Controller('veridian/gmail')
export class VeridianGmailRetourController {
  @Get('retour')
  @UseGuards(PublicEndpointGuard, NoPermissionGuard)
  retour(@Query('mail_status') statut: string, @Res() response: Response) {
    return response
      .status(200)
      .setHeader('Content-Security-Policy', PAGE_RETOUR_CSP)
      .setHeader('Cache-Control', 'no-store')
      .type('html')
      .send(pageRetour(statut));
  }
}
