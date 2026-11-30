import { Controller, Get, UseGuards } from '@nestjs/common';

import { LiensInstallationService } from 'src/engine/core-modules/veridian-ia/services/liens-installation.service';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { PublicEndpointGuard } from 'src/engine/guards/public-endpoint.guard';

// Public on purpose: the Hub serves the same links publicly, they carry no secret and no identity.
@Controller('veridian/ia/liens')
export class LiensInstallationController {
  constructor(
    private readonly liensInstallationService: LiensInstallationService,
  ) {}

  // `hub`: la base du Hub (HUB_URL, sans barre finale), toujours servie, même quand les liens ne le sont pas.
  // Le bouton « Connecter Claude » (VER-278) en a besoin à l'instant d'une erreur IA.
  @Get()
  @UseGuards(PublicEndpointGuard, NoPermissionGuard)
  async get() {
    return { ...(await this.liensInstallationService.get()), hub: this.liensInstallationService.hubBase() };
  }
}
