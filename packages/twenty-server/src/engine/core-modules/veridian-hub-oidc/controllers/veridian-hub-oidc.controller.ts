import { Body, Controller, Get, Logger, Post, Query, Req, Res, UseGuards } from '@nestjs/common';

import { type CookieOptions, type Request, type Response } from 'express';

import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import {
  HUB_OIDC_BACKCHANNEL_PATH,
  HUB_OIDC_END_PATH,
  HUB_OIDC_ID_TOKEN_COOKIE,
  HUB_OIDC_ID_TOKEN_COOKIE_TTL_S,
  HUB_OIDC_LOGOUT_JTI_TTL_MS,
  HUB_OIDC_NO_SPACE_COOKIE,
  HUB_OIDC_NO_SPACE_COOKIE_TTL_S,
  HUB_OIDC_RETURN_PATH,
  HUB_OIDC_START_PATH,
  HUB_OIDC_TRANSACTION_COOKIE,
  HUB_OIDC_TRANSACTION_TTL_S,
} from 'src/engine/core-modules/veridian-hub-oidc/constants/veridian-hub-oidc.constant';
import { VeridianHubOidcClientService } from 'src/engine/core-modules/veridian-hub-oidc/services/veridian-hub-oidc-client.service';
import { VeridianHubOidcSessionService } from 'src/engine/core-modules/veridian-hub-oidc/services/veridian-hub-oidc-session.service';
import { buildHubOidcPage } from 'src/engine/core-modules/veridian-hub-oidc/utils/build-hub-oidc-page.util';
import {
  deriveHubOidcCookieKey,
  readSignedCookieValue,
  signCookieValue,
} from 'src/engine/core-modules/veridian-hub-oidc/utils/signed-cookie.util';
import {
  isHubOidcConfigured,
  readHubOidcSettings,
} from 'src/engine/core-modules/veridian-hub-oidc/utils/is-hub-oidc-configured.util';
import { SIGN_IN_PAGE_CONTENT_SECURITY_POLICY } from 'src/engine/core-modules/veridian-hub-sso/utils/build-sign-in-page.util';
import { parseOwnUrl } from 'src/engine/core-modules/veridian-hub-sso/utils/parse-own-url.util';
import { VeridianHubSsoService } from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-sso.service';
import { VeridianGrantService } from 'src/engine/core-modules/veridian-delegation/services/veridian-grant.service';
import { VeridianDelegationService } from 'src/engine/core-modules/veridian-delegation/services/veridian-delegation.service';
import { parseHubGrants } from 'src/engine/core-modules/veridian-delegation/utils/parse-hub-grants.util';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { PublicEndpointGuard } from 'src/engine/guards/public-endpoint.guard';
import { isAccesCrmExige } from 'src/engine/core-modules/veridian-hub-sso/utils/acces-crm.util';
import { localeDuHub } from 'src/engine/core-modules/veridian-hub-sso/utils/locale-du-hub.util';

type TransactionPayload = {
  state: string;
  nonce: string;
  verifier: string;
  next?: string;
  exp: number;
};

const readCookie = (request: Request, name: string): string | undefined => {
  const header = request.headers.cookie ?? '';

  for (const part of header.split(';')) {
    const index = part.indexOf('=');

    if (index > 0 && part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }

  return undefined;
};

const startPath = (next?: string) =>
  next ? `${HUB_OIDC_START_PATH}?next=${encodeURIComponent(next)}` : HUB_OIDC_START_PATH;

// Le fournisseur OIDC du Hub (VER-275). Départ et retour sont sur l'hôte nu ou un sous-domaine d'espace ; les cookies
// de transaction portent le domaine de l'hôte nu, lisibles aux deux bouts. Aucune règle d'identité ici : elle vit dans
// VeridianHubSsoService, que le rebond utilise aussi.
@Controller()
@UseGuards(PublicEndpointGuard, NoPermissionGuard)
export class VeridianHubOidcController {
  private readonly logger = new Logger('VeridianHubOidc');

  constructor(
    private readonly twentyConfigService: TwentyConfigService,
    private readonly clientService: VeridianHubOidcClientService,
    private readonly sessionService: VeridianHubOidcSessionService,
    private readonly veridianHubSsoService: VeridianHubSsoService,
    private readonly veridianDelegationService: VeridianDelegationService,
    private readonly veridianGrantService: VeridianGrantService,
  ) {}

  // Poignées de délégation (VER-246) : jamais bloquantes. Un échec se journalise, la connexion va sans poignées.
  private async attachPoignees(hubUserId: string, idToken: string): Promise<void> {
    try {
      const grants = parseHubGrants(await this.veridianDelegationService.poigneesAtSignIn(idToken));

      await this.veridianGrantService.storeAtSignIn(hubUserId, grants);
    } catch (error) {
      this.logger.warn(`hub_oidc_poignees_ignorees ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private serverUrl(): string {
    return this.twentyConfigService.get('SERVER_URL');
  }

  private cookieKey(): Buffer {
    return deriveHubOidcCookieKey(this.twentyConfigService.get('APP_SECRET'));
  }

  private cookieOptions(maxAge?: number): CookieOptions {
    const server = new URL(this.serverUrl());

    // Hôte nu : l'hôte de Twenty et ses sous-domaines d'espace. Jamais .veridian.site, que porte le Hub.
    return {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: server.protocol === 'https:',
      ...(server.hostname === 'localhost' ? {} : { domain: server.hostname }),
      ...(maxAge === undefined ? {} : { maxAge }),
    };
  }

  private hubUrl(): string | null {
    return process.env.HUB_URL?.trim().replace(/\/+$/, '') || null;
  }

  private redirectUri(): string {
    return new URL(HUB_OIDC_RETURN_PATH, this.serverUrl()).toString();
  }

  private page(
    response: Response,
    status: number,
    content: Parameters<typeof buildHubOidcPage>[0],
  ) {
    return response
      .status(status)
      .setHeader('Content-Security-Policy', SIGN_IN_PAGE_CONTENT_SECURITY_POLICY)
      .type('html')
      .send(buildHubOidcPage(content));
  }

  @Get(HUB_OIDC_START_PATH.slice(1))
  async start(
    @Query('next') next: string,
    @Query('silencieux') silencieux: string,
    @Res() response: Response,
  ) {
    if (!isHubOidcConfigured(process.env)) {
      return response.status(503).json({ error: 'hub_oidc_not_configured' });
    }

    const ownNext = parseOwnUrl(next, this.serverUrl());
    const target = ownNext ? `${ownNext.origin}${ownNext.path}` : undefined;
    const silent = silencieux === '1';
    const transaction = this.clientService.newTransaction();
    const payload: TransactionPayload = {
      state: transaction.state,
      nonce: transaction.nonce,
      verifier: transaction.verifier,
      next: target,
      exp: Date.now() + HUB_OIDC_TRANSACTION_TTL_S * 1000,
    };

    try {
      const url = await this.clientService.authorizationUrl({
        redirectUri: this.redirectUri(),
        state: transaction.state,
        nonce: transaction.nonce,
        challenge: transaction.challenge,
        silencieux: silent,
      });

      response.cookie(
        HUB_OIDC_TRANSACTION_COOKIE,
        signCookieValue(this.cookieKey(), payload),
        this.cookieOptions(HUB_OIDC_TRANSACTION_TTL_S * 1000),
      );

      return response.redirect(url);
    } catch (error) {
      this.logger.error(`hub_oidc_depart_impossible ${error instanceof Error ? error.message : String(error)}`);

      return this.page(response, 503, {
        title: 'Connexion indisponible',
        message: 'Le service de connexion Veridian ne répond pas. Réessayez dans un instant.',
        buttonUrl: startPath(target),
        buttonLabel: 'Réessayer',
      });
    }
  }

  @Get(HUB_OIDC_RETURN_PATH.slice(1))
  async return(
    @Query() query: Record<string, string | undefined>,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    if (!isHubOidcConfigured(process.env)) {
      return response.status(503).json({ error: 'hub_oidc_not_configured' });
    }

    const transaction = readSignedCookieValue<TransactionPayload>(
      this.cookieKey(),
      readCookie(request, HUB_OIDC_TRANSACTION_COOKIE),
    );

    // La transaction est à usage unique : elle part dans tous les cas.
    response.clearCookie(HUB_OIDC_TRANSACTION_COOKIE, this.cookieOptions());

    if (!transaction) {
      return this.page(response, 400, {
        title: 'Connexion expirée',
        message: 'Votre demande de connexion a expiré. Recommencez.',
        buttonUrl: startPath(),
      });
    }

    if (query.state !== transaction.state) {
      return this.page(response, 400, {
        title: 'Connexion refusée',
        message: 'La réponse ne correspond pas à votre demande. Recommencez.',
        buttonUrl: startPath(),
      });
    }

    if (typeof query.error === 'string') {
      // prompt=none sans session Hub : pas d'écran ici, un bouton, et pas de nouvel essai automatique.
      if (query.error === 'login_required') {
        return this.page(response, 200, {
          title: 'Connexion requise',
          message: 'Connectez-vous avec votre compte Veridian pour ouvrir votre espace.',
          buttonUrl: startPath(transaction.next),
        });
      }

      // Le Hub demande une interaction : on la conduit, sans ouvrir de boucle automatique.
      if (query.error === 'interaction_required') {
        return response.redirect(startPath(transaction.next));
      }

      return this.page(response, 403, {
        title: 'Connexion refusée',
        message: 'Le Hub Veridian n’a pas accordé la connexion.',
        buttonUrl: startPath(),
      });
    }

    let claims: Awaited<ReturnType<VeridianHubOidcClientService['exchangeCode']>>;

    try {
      claims = await this.clientService.exchangeCode({
        redirectUri: this.redirectUri(),
        query,
        state: transaction.state,
        nonce: transaction.nonce,
        verifier: transaction.verifier,
      });
    } catch (error) {
      this.logger.warn(`hub_oidc_retour_refuse ${error instanceof Error ? error.message : String(error)}`);

      return this.page(response, 400, {
        title: 'Connexion refusée',
        message: 'La réponse du Hub n’a pas pu être vérifiée. Recommencez.',
        buttonUrl: startPath(),
      });
    }

    const hubUserId = claims.claims.sub;
    const email = typeof claims.claims.email === 'string' ? claims.claims.email : '';
    const orgs = Array.isArray(claims.claims.veridian_orgs) ? claims.claims.veridian_orgs : [];

    if (!email) {
      return this.page(response, 400, {
        title: 'Connexion refusée',
        message: 'Le Hub n’a pas transmis d’adresse pour ce compte.',
      });
    }

    const emailProven = claims.claims.email_verified === true;
    const outcome = await this.sessionService.openSession({
      hubUserId,
      email,
      emailProven,
      next: transaction.next,
      orgsCount: orgs.length,
      locale: localeDuHub(claims.claims.locale),
    });

    switch (outcome.kind) {
      case 'redirect':
        response.clearCookie(HUB_OIDC_NO_SPACE_COOKIE, this.cookieOptions());
        if (claims.idToken) {
          await this.attachPoignees(hubUserId, claims.idToken);
          response.cookie(
            HUB_OIDC_ID_TOKEN_COOKIE,
            claims.idToken,
            this.cookieOptions(HUB_OIDC_ID_TOKEN_COOKIE_TTL_S * 1000),
          );
        }

        return response.redirect(outcome.url);
      case 'suspended':
        return this.page(response, 423, {
          title: 'Espace suspendu',
          message: 'Cet espace est suspendu. Contactez votre administrateur Veridian.',
        });
      case 'no_space': {
        const hubUrl = this.hubUrl();

        // Première ouverture par l'OIDC seul (carte du Hub, favori) : le rebond du Hub crée l'espace puis renvoie à /welcome.
        if (hubUrl && emailProven && !readCookie(request, HUB_OIDC_NO_SPACE_COOKIE)) {
          response.cookie(
            HUB_OIDC_NO_SPACE_COOKIE,
            '1',
            this.cookieOptions(HUB_OIDC_NO_SPACE_COOKIE_TTL_S * 1000),
          );

          return response.redirect(
            `${hubUrl}/login?next=${encodeURIComponent(new URL('/', this.serverUrl()).toString())}`,
          );
        }

        response.clearCookie(HUB_OIDC_NO_SPACE_COOKIE, this.cookieOptions());

        // VER-300 : le Hub n'a pas ouvert d'espace, donc pas de droit au CRM. On dit quoi faire, pas un refus sec.
        if (hubUrl && emailProven && isAccesCrmExige(process.env)) {
          return this.page(response, 403, {
            title: 'Le CRM fait partie de Veridian Team',
            message: 'Votre compte Veridian ne comprend pas encore le CRM. Passez à Veridian Team pour ouvrir votre espace.',
            buttonUrl: new URL(process.env.VERIDIAN_CRM_ACHAT_URL?.trim() || '/dashboard/billing', hubUrl).toString(),
            buttonLabel: 'Voir l’offre',
          });
        }

        return this.page(response, 404, {
          title: 'Aucun espace',
          message: 'Aucun espace Veridian n’est rattaché à ce compte.',
          ...(hubUrl ? { buttonUrl: `${hubUrl}/dashboard`, buttonLabel: 'Retour au Hub' } : {}),
        });
      }
      case 'rate_limited':
        return this.page(response, 429, {
          title: 'Trop de tentatives',
          message: 'Réessayez dans une minute.',
        });
    }
  }

  // Déconnexion : l'id_token porté par le cookie part en id_token_hint vers le Hub ; le retour atterrit sur la
  // page de connexion. Sans id_token, la page de connexion directement.
  @Get(HUB_OIDC_END_PATH.slice(1))
  async end(@Req() request: Request, @Res() response: Response) {
    const postLogout = new URL('/welcome?logout=1', this.serverUrl()).toString();
    const idToken = readCookie(request, HUB_OIDC_ID_TOKEN_COOKIE);
    const settings = readHubOidcSettings(process.env);

    response.clearCookie(HUB_OIDC_ID_TOKEN_COOKIE, this.cookieOptions());

    if (settings && idToken) {
      try {
        return response.redirect(
          await this.clientService.endSessionUrl(idToken, postLogout, settings.clientId),
        );
      } catch (error) {
        this.logger.warn(`hub_oidc_fin_impossible ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    return response.redirect(postLogout);
  }

  // Back-Channel Logout : le Hub signe un logout_token ; toutes les sessions de ce hub_user_id tombent. Un jeton
  // rejoué est refusé (jti mémorisé le temps de sa validité).
  @Post(HUB_OIDC_BACKCHANNEL_PATH.slice(1))
  async backchannel(@Body() body: Record<string, unknown> | undefined, @Res() response: Response) {
    if (!isHubOidcConfigured(process.env)) {
      return response.status(503).json({ error: 'hub_oidc_not_configured' });
    }

    const token = typeof body?.logout_token === 'string' ? body.logout_token : '';

    if (!token) {
      return response.status(400).json({ error: 'invalid_request' });
    }

    let target: Awaited<ReturnType<VeridianHubOidcClientService['verifyLogoutToken']>>;

    try {
      target = await this.clientService.verifyLogoutToken(token);
    } catch (error) {
      this.logger.warn(`hub_oidc_logout_refuse ${error instanceof Error ? error.message : String(error)}`);

      return response.status(400).json({ error: 'invalid_logout_token' });
    }

    if (!target.sub) {
      // Le Hub ne désigne qu'une session (sid) : ce module ne mémorise pas les sid. Refus explicite, pas un faux succès.
      return response.status(400).json({ error: 'sid_only_not_supported' });
    }

    const firstUse = await this.veridianHubSsoService.consumeHubLogoutJti(
      target.jti,
      HUB_OIDC_LOGOUT_JTI_TTL_MS,
    );

    if (!firstUse) {
      return response.status(400).json({ error: 'logout_token_replayed' });
    }

    const revoked = await this.veridianHubSsoService.revokeSessionsOfHubUser(target.sub);

    return response.status(200).json({ revoked });
  }
}
