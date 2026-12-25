import { Injectable, Logger } from '@nestjs/common';

import { ThrottlerException } from 'src/engine/core-modules/throttler/throttler.exception';
import {
  VeridianHubSsoService,
  WORKSPACE_SUSPENDED_LINK,
} from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-sso.service';
import { type VeridianLocale } from 'src/engine/core-modules/veridian-hub-sso/utils/locale-du-hub.util';

export type HubOidcSessionOutcome =
  | { kind: 'redirect'; url: string }
  | { kind: 'suspended' }
  | { kind: 'no_space' }
  | { kind: 'rate_limited' };

// Ouvre la session Twenty à partir d'un id_token vérifié. Les règles sont celles du rebond (CONTRAT-HUB §6bis.8) :
// identité par hub_user_id, rattachement par adresse seulement si elle est prouvée, espace demandé ou dernier actif,
// 423 si l'espace est suspendu. Le rebond et ce module appellent les mêmes méthodes de VeridianHubSsoService.
@Injectable()
export class VeridianHubOidcSessionService {
  private readonly logger = new Logger(VeridianHubOidcSessionService.name);

  constructor(private readonly veridianHubSsoService: VeridianHubSsoService) {}

  async openSession({
    hubUserId,
    email,
    emailProven,
    next,
    orgsCount,
    locale,
  }: {
    hubUserId: string;
    email: string;
    emailProven: boolean;
    next: string | undefined;
    orgsCount: number;
    locale?: VeridianLocale;
  }): Promise<HubOidcSessionOutcome> {
    // L'id_token ne porte ni la version du rôle ni les délégations que le rebond transmet : la synchro des rôles
    // reste au rebond jusqu'à ce que le Hub les ajoute (écart signalé, VER-275).
    if (orgsCount > 0) {
      this.logger.warn(`oidc_roles_non_appliques sub=${hubUserId} orgs=${orgsCount}`);
    }

    try {
      const url = await this.veridianHubSsoService.issueMagicLinkUrl(
        hubUserId,
        email,
        next,
        emailProven,
        undefined,
        locale,
      );

      if (url === WORKSPACE_SUSPENDED_LINK) {
        return { kind: 'suspended' };
      }

      return url ? { kind: 'redirect', url } : { kind: 'no_space' };
    } catch (error) {
      if (error instanceof ThrottlerException) {
        return { kind: 'rate_limited' };
      }

      throw error;
    }
  }
}
