import {
  type RawBodyRequest,
  Controller,
  Delete,
  Get,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { type CookieOptions, type Request, type Response } from 'express';

import { ThrottlerException } from 'src/engine/core-modules/throttler/throttler.exception';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { VeridianGrantService } from 'src/engine/core-modules/veridian-delegation/services/veridian-grant.service';
import { parseHubGrants } from 'src/engine/core-modules/veridian-delegation/utils/parse-hub-grants.util';
import { VeridianHubOrganisationService } from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-organisation.service';
import { VeridianHubRoleService } from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-role.service';
import { VeridianHubApiKeyService } from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-api-key.service';
import { VeridianHubPlatformAdminService } from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-platform-admin.service';
import { VeridianCorbeilleService } from 'src/engine/core-modules/veridian-corbeille/services/veridian-corbeille.service';
import { StructureRestoreError } from 'src/engine/core-modules/veridian-corbeille/utils/structure-bin-sql.util';
import { VeridianRetraitService } from 'src/engine/core-modules/veridian-retrait/services/veridian-retrait.service';
import { type RetraitDemande } from 'src/engine/core-modules/veridian-retrait/types/retrait.type';
import { readRetraitDemande } from 'src/engine/core-modules/veridian-retrait/veridian-retrait.constant';
import {
  WorkspaceException,
  WorkspaceExceptionCode,
} from 'src/engine/core-modules/workspace/workspace.exception';
import { VeridianAppsDeBaseService } from 'src/engine/core-modules/veridian-hub-sso/services/veridian-apps-de-base.service';
import {
  VeridianHubSsoService,
  WORKSPACE_SUSPENDED_LINK,
} from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-sso.service';
import {
  isSuspensionReason,
  VeridianHubSuspensionService,
} from 'src/engine/core-modules/veridian-hub-sso/services/veridian-hub-suspension.service';
import {
  buildSignInPage,
  SIGN_IN_PAGE_CONTENT_SECURITY_POLICY,
} from 'src/engine/core-modules/veridian-hub-sso/utils/build-sign-in-page.util';
import {
  isHubRole,
  isHubRoleVersion,
  isUuid,
  parseHubOrganisations,
} from 'src/engine/core-modules/veridian-hub-sso/utils/parse-hub-organisations.util';
import { parseHubOrganisation } from 'src/engine/core-modules/veridian-hub-sso/utils/parse-hub-organisation.util';
import {
  MOTIFS_ACCES_CRM,
  isMotifAccesCrm,
} from 'src/engine/core-modules/veridian-hub-sso/utils/acces-crm.util';
import { localeDuHub } from 'src/engine/core-modules/veridian-hub-sso/utils/locale-du-hub.util';
import {
  isRebondCoupe,
  parseHubEmprunt,
} from 'src/engine/core-modules/veridian-hub-sso/utils/parse-hub-emprunt.util';
import { parseOwnUrl } from 'src/engine/core-modules/veridian-hub-sso/utils/parse-own-url.util';
import { isHubOidcConfigured } from 'src/engine/core-modules/veridian-hub-oidc/utils/is-hub-oidc-configured.util';
import { isHubSignatureValid } from 'src/engine/core-modules/veridian-hub-sso/utils/is-hub-signature-valid.util';
import {
  readHubServiceConfig,
  verifyHubServiceCall,
} from 'src/engine/core-modules/veridian-hub-sso/utils/verify-hub-service-call.util';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { PublicEndpointGuard } from 'src/engine/guards/public-endpoint.guard';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SIGNED_OUT_COOKIE = 'veridian_signed_out';
const AUTO_TRY_COOKIE = 'veridian_hub_try';
const HUB_OIDC_ID_TOKEN_COOKIE = 'veridian_hub_oidc_idt';
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const FIVE_MINUTES_MS = 5 * 60 * 1000;

const SUSPENSION_ERRORS = {
  not_found: [404, 'tenant_not_found'],
  workspace_gone: [410, 'workspace_gone'],
  not_active: [409, 'workspace_not_active'],
  not_suspended_by_hub: [409, 'not_suspended_by_hub'],
} as const;

const ORGANISATION_ERRORS = {
  tenant_not_linked: 404,
  workspace_suspended: 423,
  logo_unreachable: 502,
  members_failed: 502,
};

const SUPPORTED_PLANS = [
  'free',
  'freemium',
  'starter',
  'pro',
  'business',
  'enterprise',
  'lifetime_site_vitrine',
  'lifetime_partner',
  'internal',
];

const readHeader = (request: Request, name: string): string | undefined => {
  const value = request.headers[name];

  return Array.isArray(value) ? value[0] : value;
};

// undefined : pas de Bearer. '' : un en-tête Authorization présent mais mal formé (refusé, jamais repassé en HMAC).
const readBearerToken = (request: Request): string | undefined => {
  const value = readHeader(request, 'authorization');

  if (value === undefined || value === '') {
    return undefined;
  }

  const match = /^Bearer\s+(\S+)$/i.exec(value.trim());

  return match ? match[1] : '';
};

// Hub to Twenty, CONTRAT-HUB §5 and §6bis.8. Authentication is the HMAC, hence the public guards.
@Controller()
@UseGuards(PublicEndpointGuard, NoPermissionGuard)
export class VeridianHubSsoController {
  constructor(
    private readonly veridianHubSsoService: VeridianHubSsoService,
    private readonly twentyConfigService: TwentyConfigService,
    private readonly veridianHubRoleService: VeridianHubRoleService,
    private readonly veridianHubOrganisationService: VeridianHubOrganisationService,
    private readonly veridianHubSuspensionService: VeridianHubSuspensionService,
    private readonly veridianGrantService: VeridianGrantService,
    private readonly veridianHubPlatformAdminService: VeridianHubPlatformAdminService,
    private readonly veridianAppsDeBaseService: VeridianAppsDeBaseService,
    private readonly veridianHubApiKeyService: VeridianHubApiKeyService,
    private readonly veridianRetraitService: VeridianRetraitService,
    private readonly veridianCorbeilleService: VeridianCorbeilleService,
  ) {}

  private readonly signatureLogger = new Logger('VeridianHubSignature');
  private readonly serviceLogger = new Logger('VeridianHubService');
  private readonly logger = new Logger(VeridianHubSsoController.name);

  // Returns false once it has answered: the caller stops there.
  // VER-283: un Bearer (jeton de compte de service du Hub) passe par la porte de service, jamais par le HMAC.
  private async isAuthenticHubCall(
    request: RawBodyRequest<Request>,
    response: Response,
    signedPayload: Buffer | undefined = request.rawBody,
    options: { allowServiceToken: boolean } = { allowServiceToken: true },
  ): Promise<boolean> {
    const bearer = readBearerToken(request);

    if (bearer !== undefined) {
      return this.isAuthenticServiceCall(
        request,
        response,
        bearer,
        options.allowServiceToken,
      );
    }

    const secrets = [
      process.env.HUB_API_SECRET,
      process.env.HUB_API_SECRET_NEXT,
    ].filter(isNonEmptyString);

    if (secrets.length === 0) {
      response.status(503).json({ error: 'hub_sso_not_configured' });

      return false;
    }

    const signature = readHeader(request, 'x-veridian-hub-signature');
    const version =
      readHeader(request, 'x-veridian-sig-version')?.trim() === '2' ? 'v2' : 'v1';

    // Veridian (26/11/2026): once the Hub signs v2 for the CRM (HMAC_V2_APPS), v1 is refused, as in Notifuse.
    if (version === 'v1' && process.env.VERIDIAN_HMAC_REQUIRE_V2 === 'true') {
      response.status(401).json({ error: 'signature_v2_required' });

      return false;
    }

    const isSigned = isHubSignatureValid({
      rawBody: signedPayload,
      timestamp: readHeader(request, 'x-veridian-timestamp'),
      signature,
      secrets,
      version,
      route: { method: request.method, originalUrl: request.originalUrl },
    });

    if (!isSigned || !isNonEmptyString(signature)) {
      response.status(401).json({ error: 'invalid_signature' });

      return false;
    }

    // Veridian (26/11/2026): counted before VERIDIAN_HMAC_REQUIRE_V2 is set (a day without any v1 call).
    if (version === 'v1') {
      this.signatureLogger.warn(
        `hub_signature_v1 ${JSON.stringify({ method: request.method, route: (request.originalUrl ?? '').split('?')[0].replace(/[0-9a-f-]{36}/gi, ':id') })}`,
      );
    }

    if (!(await this.veridianHubSsoService.consumeHubSignature(signature))) {
      response.status(401).json({ error: 'signature_already_used' });

      return false;
    }

    return true;
  }

  // VER-283, CONTRAT-CLI §6.5 : compte de service plateforme, portée apps:ecriture:crm (lecture sur les GET).
  // Journalise veridian_compte et jti à chaque appel accepté, et le motif à chaque refus.
  private async isAuthenticServiceCall(
    request: RawBodyRequest<Request>,
    response: Response,
    token: string,
    allowServiceToken: boolean,
  ): Promise<boolean> {
    const route = (request.originalUrl ?? '')
      .split('?')[0]
      .replace(/[0-9a-f-]{36}/gi, ':id');

    if (!allowServiceToken) {
      this.serviceLogger.warn(
        `service_refused ${JSON.stringify({ reason: 'route_hmac_seul', method: request.method, route })}`,
      );

      response.status(403).json({ error: 'service_token_not_allowed' });

      return false;
    }

    const config = readHubServiceConfig();

    if (!config.enabled) {
      this.serviceLogger.warn(
        `service_refused ${JSON.stringify({ reason: 'porte_fermee', method: request.method, route })}`,
      );

      response.status(401).json({ error: 'service_token_disabled' });

      return false;
    }

    const check = await verifyHubServiceCall({
      token,
      method: request.method,
      issuer: config.issuer,
      jwksUrl: config.jwksUrl,
    });

    if (!check.ok) {
      this.serviceLogger.warn(
        `service_refused ${JSON.stringify({ reason: check.reason, method: request.method, route })}`,
      );

      if (check.unavailable) {
        response.status(503).json({ error: 'hub_jwks_unavailable' });
      } else {
        response.status(401).json({ error: 'invalid_service_token' });
      }

      return false;
    }

    this.serviceLogger.log(
      `service_call ${JSON.stringify({ veridian_compte: check.compte, jti: check.jti, method: request.method, route })}`,
    );

    return true;
  }

  private rejectInvalidBody(response: Response) {
    return response.status(400).json({ error: 'invalid_body' });
  }

  // CONTRAT-HUB §5.19.7: a person is named by hub_user_id, the email is information.
  private rejectInvalidPayload(response: Response) {
    return response.status(400).json({ error: 'invalid_payload' });
  }

  @Post('api/sso/issue-magic-link')
  async issueMagicLink(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    // VER-283 : ouvre une session dans un espace client, donc HMAC seul. Le jeton de service y est refusé.
    if (
      !(await this.isAuthenticHubCall(request, response, request.rawBody, {
        allowServiceToken: false,
      }))
    ) {
      return;
    }

    const { email, hub_user_id: hubUserId, next } = request.body ?? {};

    if (!isNonEmptyString(email) || !UUID_PATTERN.test(hubUserId ?? '')) {
      return this.rejectInvalidBody(response);
    }

    const emprunt = parseHubEmprunt(request.body?.emprunt);

    if (emprunt === 'invalide') {
      return response.status(400).json({ error: 'emprunt_expire' });
    }

    if (emprunt === 'absent' && isRebondCoupe(process.env)) {
      return response.status(410).json({ error: 'rebond_coupe' });
    }

    if (emprunt !== 'absent') {
      // Trace de l'entrée par emprunt (§6bis.8.3) : rien d'autre ne change pour le client, ni rôle ni délégation.
      this.logger.log(
        `emprunt_entree id=${emprunt.id} par=${emprunt.par} hub_user_id=${hubUserId} expire_le=${emprunt.expireLe.toISOString()}`,
      );
    } else {
      await this.veridianHubRoleService.applyRolesAtSignIn(
        hubUserId,
        parseHubOrganisations(request.body?.organisations),
      );
    }

    try {
      // VER-263 : la marque borne le lien d'emprunt à expire_le, jusqu'à l'échange (CONTRAT-HUB §6bis.8.3).
      const marqueEmprunt =
        emprunt === 'absent'
          ? undefined
          : {
              empruntId: emprunt.id,
              par: emprunt.par,
              hubUserId,
              expireLe: emprunt.expireLe.toISOString(),
            };

      const magicLinkUrl = await this.veridianHubSsoService.issueMagicLinkUrl(
        hubUserId,
        email,
        next,
        request.body?.email_proven === true,
        marqueEmprunt,
        localeDuHub(request.body?.locale),
      );

      if (magicLinkUrl === WORKSPACE_SUSPENDED_LINK) {
        return response.status(423).json({ error: 'workspace_suspended' });
      }

      if (!magicLinkUrl) {
        return response.status(400).json({
          error: 'user_not_in_app',
          hint: 'no workspace for this hub_user_id',
        });
      }

      if (emprunt === 'absent') {
        await this.veridianGrantService.storeAtSignIn(
          hubUserId,
          parseHubGrants(request.body?.delegations),
        );
      }

      // emprunt_journalise : la marque est posée et l'entrée tracée (le Hub ne suppose rien sans ce champ).
      return response.status(200).json({
        magic_link_url: magicLinkUrl,
        ...(emprunt === 'absent' ? {} : { emprunt_journalise: true }),
      });
    } catch (error) {
      if (error instanceof ThrottlerException) {
        return response.status(429).json({ error: 'rate_limited' });
      }

      throw error;
    }
  }

  @Get('auth/token')
  async followMagicLink(
    @Query('t') token: string,
    @Query('next') nextPath: string,
    @Res() response: Response,
  ) {
    const redirectUrl = isNonEmptyString(token)
      ? await this.veridianHubSsoService.resolveRedirectUrl(token, nextPath)
      : null;

    if (redirectUrl) {
      // Successful sign-in: both markers of §6bis.8.0 fall.
      for (const cookie of [SIGNED_OUT_COOKIE, AUTO_TRY_COOKIE]) {
        response.clearCookie(cookie, this.markerCookieOptions());
      }
    }

    return response.redirect(
      redirectUrl ?? this.twentyConfigService.get('SERVER_URL'),
    );
  }

  private markerCookieOptions(): CookieOptions {
    const server = new URL(this.twentyConfigService.get('SERVER_URL'));

    // Scoped to this app and its workspaces, never to .veridian.site.
    return {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: server.protocol === 'https:',
      ...(server.hostname === 'localhost' ? {} : { domain: server.hostname }),
    };
  }

  // Nobody signs in here: CONTRAT-HUB §6bis.8.0, automatic bounce to the Hub, once,
  // on a full navigation only. Otherwise this page, whose button bounces without `auto`.
  @Get('welcome')
  async welcome(
    @Query('logout') logout: string,
    @Query('next') next: string,
    @Query('returnToPath') returnToPath: string,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    const hubUrl = process.env.HUB_URL;

    if (!hubUrl) {
      return response.status(503).json({ error: 'hub_sso_not_configured' });
    }

    const serverUrl = this.twentyConfigService.get('SERVER_URL');
    const fetchDest = readHeader(request, 'sec-fetch-dest');
    const fetchMode = readHeader(request, 'sec-fetch-mode');

    if (fetchMode !== undefined && fetchMode !== 'navigate') {
      return response.status(401).json({ error: 'unauthenticated' });
    }

    const ownOrigin =
      parseOwnUrl(
        `${request.protocol}://${readHeader(request, 'host')}/`,
        serverUrl,
      )?.origin ?? serverUrl;
    // Twenty carries the requested page in returnToPath when it changes domain.
    const requestedPath =
      returnToPath?.startsWith('/') && !returnToPath.startsWith('//')
        ? returnToPath
        : '';
    const target = parseOwnUrl(next, serverUrl)
      ? next
      : `${ownOrigin}${requestedPath}`;
    const bounce = `${hubUrl}/api/auth/bounce/prepare?next=${encodeURIComponent(target)}`;
    const cookies = readHeader(request, 'cookie') ?? '';
    const options = this.markerCookieOptions();
    // VER-275 : fournisseur OIDC du Hub branché. Départ, bouton et déconnexion passent par lui ; sinon, le rebond.
    const oidc = isHubOidcConfigured(process.env);
    const oidcStart = `${ownOrigin}/auth/hub/connexion?next=${encodeURIComponent(target)}`;

    if (logout === '1') {
      response.cookie(SIGNED_OUT_COOKIE, '1', {
        ...options,
        maxAge: ONE_YEAR_MS,
      });

      // Session ouverte par l'OIDC : le Hub la termine (id_token_hint), puis le retour revient ici.
      if (oidc && cookies.includes(`${HUB_OIDC_ID_TOKEN_COOKIE}=`)) {
        return response.redirect(`${ownOrigin}/auth/hub/deconnexion`);
      }
    }

    const isBlocked =
      logout === '1' ||
      cookies.includes(`${SIGNED_OUT_COOKIE}=`) ||
      cookies.includes(`${AUTO_TRY_COOKIE}=`) ||
      fetchDest === 'iframe';

    if (isBlocked) {
      return response
        .status(200)
        .setHeader('Content-Security-Policy', SIGN_IN_PAGE_CONTENT_SECURITY_POLICY)
        .type('html')
        .send(oidc ? buildSignInPage(oidcStart, 'Se connecter') : buildSignInPage(bounce));
    }

    response.cookie(AUTO_TRY_COOKIE, '1', { ...options, maxAge: FIVE_MINUTES_MS });

    // Connexion silencieuse (prompt=none) : une seule tentative, comme le rebond.
    return response.redirect(
      oidc
        ? `${ownOrigin}/auth/hub/connexion?silencieux=1&next=${encodeURIComponent(target)}`
        : `${bounce}&auto=1`,
    );
  }

  @Post('api/tenants/provision')
  async provision(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const {
      tenant_id: tenantId,
      owner_email: ownerEmail,
      workspace_name: workspaceName,
      plan,
      metadata,
    } = request.body ?? {};
    const hubUserId =
      request.body?.owner_hub_user_id ?? metadata?.hub_user_id;

    if (
      !UUID_PATTERN.test(tenantId ?? '') ||
      !UUID_PATTERN.test(hubUserId ?? '') ||
      !isNonEmptyString(ownerEmail) ||
      !isNonEmptyString(workspaceName)
    ) {
      return this.rejectInvalidBody(response);
    }

    if (!SUPPORTED_PLANS.includes(plan)) {
      return response
        .status(400)
        .json({ error: 'invalid_plan', supported: SUPPORTED_PLANS });
    }

    const acces = request.body?.acces ?? metadata?.acces ?? undefined;

    if (acces !== undefined && !isMotifAccesCrm(acces)) {
      return response
        .status(400)
        .json({ error: 'invalid_acces', supported: MOTIFS_ACCES_CRM });
    }

    const result = await this.veridianHubSsoService.provisionTenant({
      tenantId,
      ownerEmail,
      workspaceName: workspaceName.slice(0, 32),
      hubUserId,
      plan,
      emailProven: request.body?.email_proven === true,
      locale: localeDuHub(request.body?.locale ?? metadata?.locale),
      acces,
    });

    if (result.status !== 'ok') {
      return response
        .status(result.status === 'crm_access_required' ? 403 : 409)
        .json({ error: result.status });
    }

    // Espace neuf : la réponse attend ses apps de base, l'espace est stable quand on y entre (Hub d'accord, 23/12).
    // Un retard ne fait jamais échouer la création : l'espace existe, la réponse le dit.
    const appsDeBase = result.created
      ? await this.veridianAppsDeBaseService.attendrePosees(result.workspaceId).catch((error: unknown) => {
          this.logger.warn(`apps_de_base_illisibles workspace=${result.workspaceId} ${error instanceof Error ? error.message : String(error)}`);

          return { posees: false };
        })
      : undefined;

    return response.status(200).json({
      ...(appsDeBase ? { base_apps_ready: appsDeBase.posees } : {}),
      tenant_id: tenantId,
      workspace_id: result.workspaceId,
      owner_user_id: result.ownerUserId,
      owner_email: ownerEmail,
      plan,
      created: result.created,
      magic_link: result.magicLink,
      auto_login_url: result.magicLink,
    });
  }

  // CONTRAT-BILLING v2 §3. Body errors follow CONTRAT-HUB §5.10.
  @Post('api/tenants/update-plan')
  async updatePlan(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const decision = await this.veridianHubSsoService.updateTenantPlan(
      request.body ?? {},
    );

    if (decision.kind === 'reject') {
      return response.status(decision.status).json({
        error: decision.error,
        message: decision.error,
        ...(decision.details ? { details: decision.details } : {}),
      });
    }

    return response.status(200).json(decision.response);
  }

  private rejectSuspension(
    response: Response,
    status: keyof typeof SUSPENSION_ERRORS,
  ) {
    const [code, error] = SUSPENSION_ERRORS[status];

    return response.status(code).json({ error });
  }

  // CONTRAT-HUB §5.4. Idempotent in both directions.
  @Post('api/tenants/suspend')
  async suspendTenant(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const { tenant_id: tenantId, reason } = request.body ?? {};

    if (!isNonEmptyString(tenantId) || !isSuspensionReason(reason)) {
      return this.rejectInvalidBody(response);
    }

    const outcome = await this.veridianHubSuspensionService.suspend(
      tenantId,
      reason,
    );

    if (outcome.status !== 'ok') {
      return this.rejectSuspension(response, outcome.status);
    }

    return response
      .status(200)
      .json({ tenant_id: tenantId, suspended_at: outcome.at });
  }

  @Post('api/tenants/resume')
  async resumeTenant(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const { tenant_id: tenantId } = request.body ?? {};

    if (!isNonEmptyString(tenantId)) {
      return this.rejectInvalidBody(response);
    }

    const outcome = await this.veridianHubSuspensionService.resume(tenantId);

    if (outcome.status !== 'ok') {
      return this.rejectSuspension(response, outcome.status);
    }

    return response
      .status(200)
      .json({ tenant_id: tenantId, resumed_at: outcome.at });
  }

  @Post('api/tenants/:tenantId/sync-member')
  async syncMember(
    @Param('tenantId') tenantId: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const { hub_user_id: hubUserId, role } = request.body ?? {};
    const email = request.body?.email ?? request.body?.user_email;

    if (!isNonEmptyString(email) || !UUID_PATTERN.test(hubUserId ?? '')) {
      return this.rejectInvalidPayload(response);
    }

    const workspaceId =
      await this.veridianHubSsoService.findWorkspaceIdByTenant(tenantId);

    if (!workspaceId) {
      return response.status(404).json({ error: 'tenant_not_found' });
    }

    const result = await this.veridianHubSsoService.attachMember({
      workspaceId,
      hubUserId,
      email,
      emailProven: request.body?.email_proven === true,
      locale: localeDuHub(request.body?.locale),
    });

    if (result.status !== 'ok') {
      return response
        .status(result.status === 'workspace_suspended' ? 423 : 409)
        .json({ error: result.status });
    }

    return response.status(200).json({
      tenant_id: tenantId,
      hub_user_id: hubUserId,
      user_email: email,
      synced: true,
      app_user_id: result.userId,
      app_role: role ?? 'member',
    });
  }

  @Post('api/hub/members/role')
  async applyMemberRole(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const {
      hub_tenant_id: hubTenantId,
      hub_user_id: hubUserId,
      role,
      version,
      carried,
    } = request.body ?? {};

    if (isUuid(hubTenantId) && carried === false) {
      const released = await this.veridianHubRoleService.release(hubTenantId);

      return released.status === 'tenant_not_linked'
        ? response.status(404).json({ error: released.status })
        : response.status(200).json({ applied: false, reason: 'released' });
    }

    if (
      !isUuid(hubTenantId) ||
      !isUuid(hubUserId) ||
      !isHubRole(role) ||
      !isHubRoleVersion(version)
    ) {
      return this.rejectInvalidBody(response);
    }

    const result = await this.veridianHubRoleService.applyRole({
      hubTenantId,
      hubUserId,
      role,
      version,
    });

    if (result.status === 'tenant_not_linked') {
      return response.status(404).json({ error: result.status });
    }

    if (!result.applied && result.reason === 'admin_withdrawn') {
      return response.status(409).json({ error: 'admin_withdrawn' });
    }

    return response
      .status(200)
      .json(
        result.applied
          ? { applied: true, native_role: result.nativeRole }
          : { applied: false, reason: result.reason },
      );
  }

  // CONTRAT-HUB §5.23 (VER-263): platform admins are Admin in a client workspace, never owner; the client may take it back.
  @Post('api/hub/workspace-admins')
  async applyWorkspaceAdmin(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const {
      workspace_id: workspaceRef,
      hub_user_id: hubUserId,
      action,
      actor_hub_user_id: actor,
      reason,
      reinstate,
    } = request.body ?? {};

    if (
      !isUuid(workspaceRef) ||
      !isUuid(hubUserId) ||
      (action !== 'grant' && action !== 'revoke') ||
      !isNonEmptyString(actor) ||
      actor.length > 200 ||
      (reason !== undefined && reason !== null && typeof reason !== 'string') ||
      (reinstate !== undefined && typeof reinstate !== 'boolean')
    ) {
      return this.rejectInvalidBody(response);
    }

    const result = await this.veridianHubPlatformAdminService.apply({
      workspaceRef,
      hubUserId,
      action,
      actor,
      reason: typeof reason === 'string' ? reason.slice(0, 500) : null,
      reinstate: reinstate === true,
    });

    return result.status === 200
      ? response.status(200).json({ applied: result.applied, role: result.role })
      : response.status(result.status).json({ error: result.error });
  }

  // VER-276: the three routes behind the Hub's « Clés API » page. HMAC of the Hub only, never a service account.
  @Post('api/hub/api-keys/list')
  async listApiKeys(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    const actor = await this.readApiKeyActor(request, response);

    return actor
      ? this.answerApiKeyCall(
          response,
          await this.veridianHubApiKeyService.list(actor),
        )
      : undefined;
  }

  @Post('api/hub/api-keys/create')
  async createApiKey(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    const actor = await this.readApiKeyActor(request, response);

    if (!actor) {
      return;
    }

    const name =
      typeof request.body.name === 'string' ? request.body.name.trim() : '';

    return name.length < 1 || name.length > 60
      ? this.rejectInvalidBody(response)
      : this.answerApiKeyCall(
          response,
          await this.veridianHubApiKeyService.create({ ...actor, name }),
        );
  }

  @Post('api/hub/api-keys/revoke')
  async revokeApiKey(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    const actor = await this.readApiKeyActor(request, response);

    if (!actor) {
      return;
    }

    const apiKeyId = request.body.key_id;

    return isUuid(apiKeyId)
      ? this.answerApiKeyCall(
          response,
          await this.veridianHubApiKeyService.revoke({ ...actor, apiKeyId }),
        )
      : this.rejectInvalidBody(response);
  }

  private async readApiKeyActor(
    request: RawBodyRequest<Request>,
    response: Response,
  ): Promise<{ hubTenantId: string; hubUserId: string } | null> {
    if (
      !(await this.isAuthenticHubCall(request, response, request.rawBody, {
        allowServiceToken: false,
      }))
    ) {
      return null;
    }

    const { tenant_id: hubTenantId, hub_user_id: hubUserId } =
      request.body ?? {};

    if (!isUuid(hubTenantId) || !isUuid(hubUserId)) {
      this.rejectInvalidBody(response);

      return null;
    }

    return { hubTenantId, hubUserId };
  }

  private answerApiKeyCall(
    response: Response,
    { status, ...body }: { status: number } & Record<string, unknown>,
  ) {
    return response
      .status(status)
      .set('Cache-Control', 'no-store')
      .json(body);
  }

  @Get('api/hub/workspace-admins')
  async readWorkspaceAdmins(
    @Query('workspace_id') workspaceRef: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response, Buffer.alloc(0)))) {
      return;
    }

    if (!isUuid(workspaceRef)) {
      return this.rejectInvalidBody(response);
    }

    const members = await this.veridianHubPlatformAdminService.list(workspaceRef);

    return members === null
      ? response.status(404).json({ error: 'tenant_not_found' })
      : response.status(200).json({ members });
  }

  @Get('api/veridian/workspaces/:workspaceId/corbeille')
  async listKeptStructures(
    @Param('workspaceId') workspaceId: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (
      !(await this.isAuthenticHubCall(
        request,
        response,
        request.rawBody ?? Buffer.alloc(0),
      ))
    ) {
      return;
    }

    if (!UUID_PATTERN.test(workspaceId)) {
      return this.rejectInvalidBody(response);
    }

    const gestes = await this.veridianCorbeilleService.lister(workspaceId);

    return response.status(200).json({ gestes });
  }

  @Post('api/veridian/workspaces/:workspaceId/corbeille/:geste/restore')
  async restoreKeptStructure(
    @Param('workspaceId') workspaceId: string,
    @Param('geste') geste: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (
      !(await this.isAuthenticHubCall(
        request,
        response,
        request.rawBody ?? Buffer.alloc(0),
      ))
    ) {
      return;
    }

    if (!UUID_PATTERN.test(workspaceId) || !UUID_PATTERN.test(geste)) {
      return this.rejectInvalidBody(response);
    }

    try {
      const restored = await this.veridianCorbeilleService.restaurer(
        workspaceId,
        geste,
      );

      return restored === null
        ? response.status(409).json({ error: 'workspace_busy' })
        : response.status(200).json({ geste, restored: true, ...restored });
    } catch (error) {
      if (error instanceof StructureRestoreError) {
        return response
          .status(error.code === 'geste_inconnu' ? 404 : 409)
          .json({ error: error.code, detail: error.message });
      }

      // 23505, 42P07, 42701, 42710: something with the same name or id was created since.
      if (
        ['23505', '42P07', '42701', '42710'].includes(
          (error as { code?: string })?.code ?? '',
        )
      ) {
        return response.status(409).json({ error: 'deja_recree' });
      }

      throw error;
    }
  }

  @Post('api/veridian/workspaces/:workspaceId/attach-member')
  async attachMember(
    @Param('workspaceId') workspaceId: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const { hub_user_id: hubUserId, role } = request.body ?? {};
    const email = request.body?.email ?? request.body?.hub_user_email;

    if (
      !isNonEmptyString(email) ||
      !UUID_PATTERN.test(hubUserId ?? '') ||
      !UUID_PATTERN.test(workspaceId)
    ) {
      return this.rejectInvalidPayload(response);
    }

    const result = await this.veridianHubSsoService.attachMember({
      workspaceId,
      hubUserId,
      email,
      emailProven: request.body?.email_proven === true,
      locale: localeDuHub(request.body?.locale),
    });

    if (result.status === 'workspace_not_found') {
      return response.status(404).json({ error: result.status });
    }

    if (result.status === 'workspace_suspended') {
      return response.status(423).json({ error: result.status });
    }

    if (result.status !== 'ok') {
      return response.status(409).json({ error: result.status });
    }

    return response.status(result.alreadyMember ? 200 : 201).json({
      attached: true,
      already_member: result.alreadyMember,
      member_id: result.userId,
      workspace_id: workspaceId,
      role: role ?? 'member',
      login_url: result.loginUrl,
    });
  }

  @Post('api/tenants/:tenantId/remove-member')
  async removeMember(
    @Param('tenantId') tenantId: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const hubUserId = request.body?.hub_user_id;

    if (!UUID_PATTERN.test(hubUserId ?? '')) {
      return this.rejectInvalidPayload(response);
    }

    const workspaceId =
      await this.veridianHubSsoService.findWorkspaceIdByTenant(tenantId);

    if (!workspaceId) {
      return response.status(404).json({ error: 'tenant_not_found' });
    }

    const removed = await this.veridianHubSsoService.removeMember(
      workspaceId,
      hubUserId,
    );

    return response.status(200).json({
      tenant_id: tenantId,
      hub_user_id: hubUserId,
      removed,
      removed_at: removed ? new Date().toISOString() : null,
      ...(await this.veridianHubSsoService.describeApiKeys(workspaceId)),
    });
  }

  // CONTRAT-HUB §5 and §5.8.7. An empty body erases at once, as before the signal.
  @Delete('api/tenants/:tenantId')
  async deleteTenant(
    @Param('tenantId') tenantId: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (
      !(await this.isAuthenticHubCall(
        request,
        response,
        request.rawBody ?? Buffer.alloc(0),
      ))
    ) {
      return;
    }

    const demande = readRetraitDemande(request.body);

    if (demande === 'invalide') {
      return this.rejectInvalidBody(response);
    }

    try {
      if (demande.effacement === 'differe') {
        const retrait = await this.withdrawTenant(tenantId, demande);

        if (retrait.status === 'not_found') {
          return response.status(404).json({ error: 'tenant_not_found' });
        }

        if (retrait.status === 'ok') {
          return response.status(200).json({
            tenant_id: tenantId,
            deleted: true,
            purge_eligible_at: retrait.purgeEligibleAt,
          });
        }
      }

      const deletedLive =
        await this.veridianHubSsoService.deleteTenant(tenantId);
      const deletedWithdrawn =
        await this.veridianRetraitService.effacer(tenantId);

      return deletedLive || deletedWithdrawn
        ? response.status(200).json({ tenant_id: tenantId, deleted: true })
        : response.status(404).json({ error: 'tenant_not_found' });
    } catch (error) {
      if (
        error instanceof WorkspaceException &&
        error.code === WorkspaceExceptionCode.APPLICATION_UNINSTALL_IN_PROGRESS
      ) {
        return response
          .setHeader('Retry-After', '10')
          .status(409)
          .json({ error: 'workspace_busy' });
      }

      throw error;
    }
  }

  private async withdrawTenant(
    tenantId: string,
    demande: RetraitDemande,
  ): Promise<
    | { status: 'not_found' | 'rien_a_garder' }
    | { status: 'ok'; purgeEligibleAt: string }
  > {
    const noted = await this.veridianRetraitService.noter(tenantId, demande);

    if (noted.status === 'deja_retire') {
      return { status: 'ok', purgeEligibleAt: noted.purgeEligibleAt };
    }

    if (noted.status !== 'note') {
      return { status: noted.status };
    }

    const cut = await this.veridianHubSuspensionService.suspend(
      tenantId,
      'admin_action',
    );

    if (cut.status !== 'ok') {
      return { status: 'rien_a_garder' };
    }

    await this.veridianRetraitService.masquer(tenantId);

    return { status: 'ok', purgeEligibleAt: noted.purgeEligibleAt };
  }

  @Post('api/tenants/:tenantId/restore')
  async restoreTenant(
    @Param('tenantId') tenantId: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (
      !(await this.isAuthenticHubCall(
        request,
        response,
        request.rawBody ?? Buffer.alloc(0),
      ))
    ) {
      return;
    }

    const retrait = await this.veridianRetraitService.demasquer(tenantId);

    if (retrait.status !== 'ok') {
      return retrait.status === 'espace_remplace'
        ? response.status(409).json({ error: 'espace_remplace' })
        : response.status(404).json({ error: 'tenant_not_found' });
    }

    if (!retrait.etaitSuspendu) {
      const resumed = await this.veridianHubSuspensionService.resume(tenantId);

      if (resumed.status !== 'ok') {
        return this.rejectSuspension(response, resumed.status);
      }
    }

    await this.veridianRetraitService.oublier(tenantId);

    return response.status(200).json({
      tenant_id: tenantId,
      workspace_id: retrait.workspaceId,
      restored: true,
      status: retrait.etaitSuspendu ? 'suspended' : 'active',
    });
  }

  @Post('api/hub/users/sync')
  async syncUser(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const {
      hub_user_id: hubUserId,
      email,
      name,
      deleted,
      revoke_sessions: revokeSessions,
    } = request.body ?? {};

    if (
      !UUID_PATTERN.test(hubUserId ?? '') ||
      (email !== undefined && email !== null && !isNonEmptyString(email))
    ) {
      return this.rejectInvalidPayload(response);
    }

    const outcome = await this.veridianHubSsoService.syncUser({
      hubUserId,
      email,
      name,
      deleted,
      revokeSessions,
      locale: localeDuHub(request.body?.locale),
    });

    if (outcome !== 'synced') {
      return response
        .status(outcome === 'email_conflict' ? 409 : 404)
        .json({ error: outcome });
    }

    return response.status(200).json({ synced: true });
  }

  @Post('api/hub/organisations/sync')
  async syncOrganisation(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response))) {
      return;
    }

    const organisation = parseHubOrganisation(
      request.body,
      process.env.HUB_URL,
    );

    if ('error' in organisation) {
      return organisation.error === 'invalid_body'
        ? this.rejectInvalidBody(response)
        : response.status(422).json({ error: organisation.error });
    }

    const result =
      await this.veridianHubOrganisationService.apply(organisation);

    if (result.status !== 'ok') {
      return response
        .status(ORGANISATION_ERRORS[result.status])
        .json({ error: result.status });
    }

    return response.status(200).json(
      result.applied
        ? {
            applied: true,
            attached: result.attached,
            refused: result.refused,
          }
        : { applied: false, reason: result.reason },
    );
  }

  @Get('api/hub/organisations/sync')
  async readOrganisation(
    @Query('hub_tenant_id') hubTenantId: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response, Buffer.alloc(0)))) {
      return;
    }

    if (!isUuid(hubTenantId)) {
      return this.rejectInvalidBody(response);
    }

    const state =
      await this.veridianHubOrganisationService.readState(hubTenantId);

    return state === null
      ? response.status(404).json({ error: 'tenant_not_linked' })
      : response.status(200).json({
          version: state.version,
          logo_url: state.logoUrl,
          logo_applied: state.logoApplied,
        });
  }

  // No body on these two: the signature covers `${ts}.` (§3.8, §6.1).
  @Get('api/hub/users')
  async listUsers(
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response, Buffer.alloc(0)))) {
      return;
    }

    return response
      .status(200)
      .json({ users: await this.veridianHubSsoService.listUsers() });
  }

  @Get('api/users/by-email')
  async usersByEmail(
    @Query('hub_user_id') hubUserId: string,
    @Query('email') email: string,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
  ) {
    if (!(await this.isAuthenticHubCall(request, response, Buffer.alloc(0)))) {
      return;
    }

    if (hubUserId ? !isUuid(hubUserId) : !isNonEmptyString(email)) {
      return this.rejectInvalidPayload(response);
    }

    const workspaces = await this.veridianHubSsoService.listWorkspaces({
      hubUserId,
      email,
    });

    return response
      .status(200)
      .json(
        workspaces.length > 0 ? { found: true, workspaces } : { found: false },
      );
  }
}
