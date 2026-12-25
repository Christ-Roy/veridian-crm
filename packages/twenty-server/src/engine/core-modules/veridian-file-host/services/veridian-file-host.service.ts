import { Injectable } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import { CoreEntityCacheService } from 'src/engine/core-entity-cache/services/core-entity-cache.service';
import { WorkspaceDomainsService } from 'src/engine/core-modules/domain/workspace-domains/services/workspace-domains.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

// La CSP n'admet que 'self' (VER-265) et /file ne rend aucun en-tête CORS : un fichier servi à SERVER_URL ne se lit
// pas depuis la page d'un espace (enregistrement d'appel muet, « Failed to fetch », 26/12/2026). Un fichier se sert
// donc sur l'hôte de son espace, sous-domaine ou domaine personnalisé ; SERVER_URL reste le repli d'un espace inconnu.
@Injectable()
export class VeridianFileHostService {
  constructor(
    private readonly coreEntityCacheService: CoreEntityCacheService,
    private readonly workspaceDomainsService: WorkspaceDomainsService,
    private readonly twentyConfigService: TwentyConfigService,
  ) {}

  async origineDeLEspace(workspaceId: string): Promise<string> {
    const workspace = await this.coreEntityCacheService
      .get('workspaceEntity', workspaceId)
      .catch(() => null);

    if (!isDefined(workspace) || !isDefined(workspace.subdomain)) {
      return this.twentyConfigService.get('SERVER_URL');
    }

    return this.workspaceDomainsService.buildWorkspaceURL({ workspace }).origin;
  }
}
