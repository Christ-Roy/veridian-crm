jest.mock(
  'src/engine/core-modules/veridian-hub-mcp/services/veridian-delegated-app.service',
  () => ({ VeridianDelegatedAppService: class {} }),
);

import { generateKeyPairSync } from 'crypto';

import { type NextFunction, type Request, type Response } from 'express';
import * as jwt from 'jsonwebtoken';
import { WorkspaceActivationStatus } from 'twenty-shared/workspace';

import { getSubdomainAndCustomDomainFromHostname } from 'src/engine/core-modules/domain/domain-server-config/utils/get-subdomain-and-custom-domain-from-hostname.util';
import { VeridianHubRestAuthMiddleware } from 'src/engine/core-modules/veridian-hub-mcp/middlewares/veridian-hub-rest-auth.middleware';
import { VeridianHubMcpAuthService } from 'src/engine/core-modules/veridian-hub-mcp/services/veridian-hub-mcp-auth.service';

// 13/12/2026 : le jeton d'app du Hub ouvre REST et GraphQL comme il ouvre le MCP. Clés et JWKS sont locaux, aucun jeton réel.
const ISSUER = 'https://app.veridian.site';
const MCP_AUDIENCE = 'https://crm.app.veridian.site/mcp';
const FRONT_DOMAIN = 'crm.app.veridian.site';
const HUB_USER_ID = '0b9f3c1e-7d2a-4c55-9f1e-2a6b8c4d5e6f';
const USER_ID = 'user-1';

const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwks = {
  keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'hub-1' }],
};

// Claims of the app token as measured on 13/12 (aud crm, sub = hub_user_id, veridian_sujet personne, no org, no tenant).
const sign = (
  claims: Record<string, unknown> = {},
  options: { aud?: string; jti?: string } = {},
) =>
  jwt.sign(
    {
      email: 'agent@veridian.site',
      scope: 'apps:lecture:crm apps:ecriture:crm',
      veridian_sujet: 'personne',
      ...claims,
    },
    keys.privateKey,
    {
      algorithm: 'ES256',
      keyid: 'hub-1',
      issuer: ISSUER,
      audience: options.aud ?? 'crm',
      subject: HUB_USER_ID,
      expiresIn: 900,
      jwtid: options.jti ?? 'jti-1',
    },
  );

// Spaces of the test: the sub-domain names the space, the member list says which ones the person belongs to.
const SPACES: Record<string, string> = {
  own: 'ws-own',
  other: 'ws-other',
  stranger: 'ws-stranger',
};

const setup = ({
  memberIds = ['ws-own', 'ws-other'],
  tenantWorkspaceId = null as string | null,
} = {}) => {
  const keyValuePairRepository = {
    find: jest.fn(async () => []),
    findOne: jest.fn(async ({ where }: { where: { key: string } }) => {
      if (where.key === `veridian.hub_user:${HUB_USER_ID}`) {
        return { userId: USER_ID };
      }

      if (where.key.startsWith('veridian.hub_tenant:')) {
        return tenantWorkspaceId ? { workspaceId: tenantWorkspaceId } : null;
      }

      return null;
    }),
  };
  const userWorkspaceRepository = {
    find: jest.fn(async () =>
      memberIds.map((workspaceId) => ({
        workspaceId,
        workspace: {
          id: workspaceId,
          activationStatus: WorkspaceActivationStatus.ACTIVE,
        },
      })),
    ),
  };
  const accessTokenService = {
    generateAccessToken: jest.fn(
      async ({ workspaceId }: { workspaceId: string }) => ({
        token: `twenty-token-for-${workspaceId}`,
      }),
    ),
  };
  const domainServerConfigService = {
    getSubdomainAndCustomDomainFromUrl: (url: string) =>
      getSubdomainAndCustomDomainFromHostname({
        hostname: new URL(url).hostname,
        frontDomain: FRONT_DOMAIN,
      }),
  };
  const workspaceDomainsService = {
    resolveWorkspaceAndPublicDomain: jest.fn(async (url: string) => {
      const { subdomain } = getSubdomainAndCustomDomainFromHostname({
        hostname: new URL(url).hostname,
        frontDomain: FRONT_DOMAIN,
      });
      const workspaceId = subdomain ? SPACES[subdomain] : undefined;

      return {
        workspace: workspaceId
          ? {
              id: workspaceId,
              activationStatus: WorkspaceActivationStatus.ACTIVE,
            }
          : undefined,
        publicDomain: null,
        isPublicDomain: false,
      };
    }),
  };
  const service = new VeridianHubMcpAuthService(
    accessTokenService as never,
    keyValuePairRepository as never,
    userWorkspaceRepository as never,
    { setIfAbsent: jest.fn(async () => true) } as never,
    { ensureInstalled: jest.fn() } as never,
    { generateApplicationAccessToken: jest.fn() } as never,
    domainServerConfigService as never,
    workspaceDomainsService as never,
  );

  return { service, accessTokenService, workspaceDomainsService };
};

const DOMAIN_NU = `${FRONT_DOMAIN}`;

describe('Hub app token on REST and GraphQL (13/12/2026)', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    process.env.VERIDIAN_HUB_MCP_ISSUER = ISSUER;
    process.env.VERIDIAN_HUB_MCP_AUDIENCE = MCP_AUDIENCE;
    delete process.env.VERIDIAN_HUB_APP_AUDIENCES;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => jwks });
    global.fetch = fetchMock as never;
  });

  afterEach(() => {
    delete process.env.VERIDIAN_HUB_MCP_ISSUER;
    delete process.env.VERIDIAN_HUB_MCP_AUDIENCE;
    delete process.env.VERIDIAN_HUB_APP_AUDIENCES;
  });

  it('accepts aud crm on REST, on the domain nu: the first active space', async () => {
    const { service, accessTokenService } = setup();

    expect(await service.authenticateRest(sign(), DOMAIN_NU)).toEqual({
      kind: 'ok',
      accessToken: 'twenty-token-for-ws-own',
      workspaceId: 'ws-own',
    });
    expect(accessTokenService.generateAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_ID, workspaceId: 'ws-own' }),
    );
  });

  it('accepts aud twenty on REST (the Hub registry name of the CRM)', async () => {
    expect(
      await setup().service.authenticateRest(
        sign({}, { aud: 'twenty' }),
        DOMAIN_NU,
      ),
    ).toMatchObject({ kind: 'ok', workspaceId: 'ws-own' });
  });

  it('accepts aud crm and twenty on the MCP door too, and the MCP resource address', async () => {
    const { service } = setup();

    expect(await service.authenticate(sign())).toMatchObject({
      kind: 'ok',
      workspaceId: 'ws-own',
    });
    expect(
      await service.authenticate(sign({}, { aud: 'twenty', jti: 'jti-2' })),
    ).toMatchObject({ kind: 'ok', workspaceId: 'ws-own' });
    expect(
      await service.authenticate(sign({}, { aud: MCP_AUDIENCE, jti: 'jti-3' })),
    ).toMatchObject({ kind: 'ok', workspaceId: 'ws-own' });
  });

  it('refuses any other audience, notifuse or prospection, on REST and on MCP', async () => {
    const { service, accessTokenService } = setup();

    for (const aud of ['notifuse', 'prospection']) {
      expect(
        await service.authenticateRest(
          sign({}, { aud, jti: `jti-${aud}` }),
          DOMAIN_NU,
        ),
      ).toMatchObject({
        kind: 'refused',
        status: 401,
        error: 'invalid_hub_token',
      });
      expect(
        await service.authenticate(sign({}, { aud, jti: `mcp-${aud}` })),
      ).toMatchObject({ kind: 'refused', status: 401 });
    }
    expect(accessTokenService.generateAccessToken).not.toHaveBeenCalled();
  });

  it('reads VERIDIAN_HUB_APP_AUDIENCES: a list the operator can narrow', async () => {
    process.env.VERIDIAN_HUB_APP_AUDIENCES = 'crm';

    const { service } = setup();

    expect(await service.authenticateRest(sign(), DOMAIN_NU)).toMatchObject({
      kind: 'ok',
    });
    expect(
      await service.authenticateRest(sign({}, { aud: 'twenty' }), DOMAIN_NU),
    ).toMatchObject({ kind: 'refused', status: 401 });
  });

  it('hands a space host the space it names, when the person is a member of it', async () => {
    const { service, accessTokenService } = setup();

    expect(
      await service.authenticateRest(sign(), `other.${FRONT_DOMAIN}`),
    ).toEqual({
      kind: 'ok',
      accessToken: 'twenty-token-for-ws-other',
      workspaceId: 'ws-other',
    });
    expect(accessTokenService.generateAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'ws-other' }),
    );
  });

  it('refuses a space host the person is not a member of: 403 not_a_member, nothing minted', async () => {
    const { service, accessTokenService } = setup({
      memberIds: ['ws-own', 'ws-other'],
    });

    expect(
      await service.authenticateRest(sign(), `stranger.${FRONT_DOMAIN}`),
    ).toMatchObject({
      kind: 'refused',
      status: 403,
      error: 'not_a_member',
    });
    expect(accessTokenService.generateAccessToken).not.toHaveBeenCalled();
  });

  it('refuses an unknown space host, never the first space in silence', async () => {
    const { service, accessTokenService } = setup();

    expect(
      await service.authenticateRest(sign(), `inconnu.${FRONT_DOMAIN}`),
    ).toMatchObject({ kind: 'refused', status: 403, error: 'not_a_member' });
    expect(accessTokenService.generateAccessToken).not.toHaveBeenCalled();
  });

  it('refuses a space host when the Hub tenant names another space', async () => {
    const { service, accessTokenService } = setup({
      tenantWorkspaceId: 'ws-other',
    });

    expect(
      await service.authenticateRest(
        sign({ tenant_id: 't-1' }),
        `own.${FRONT_DOMAIN}`,
      ),
    ).toMatchObject({
      kind: 'refused',
      status: 403,
      error: 'tenant_forbidden',
    });
    expect(accessTokenService.generateAccessToken).not.toHaveBeenCalled();
  });

  it('refuses a Hub service token (veridian_sujet service) on REST and on MCP, even with a linked sub', async () => {
    const { service, accessTokenService } = setup();
    const serviceToken = sign(
      { veridian_sujet: 'service', scope: 'apps:ecriture:crm' },
      { jti: 'svc-1' },
    );

    expect(
      await service.authenticateRest(serviceToken, DOMAIN_NU),
    ).toMatchObject({
      kind: 'refused',
      status: 403,
      error: 'service_token_not_allowed',
    });
    expect(await service.authenticate(serviceToken)).toMatchObject({
      kind: 'refused',
      status: 403,
      error: 'service_token_not_allowed',
    });
    expect(accessTokenService.generateAccessToken).not.toHaveBeenCalled();
  });

  it('refuses an action token (act) on REST: those stay on MCP', async () => {
    const { service, accessTokenService } = setup();

    expect(
      await service.authenticateRest(
        sign(
          { act: { sub: 'app:prospection' }, tenant_id: 't-1' },
          { jti: 'act-1' },
        ),
        DOMAIN_NU,
      ),
    ).toMatchObject({
      kind: 'refused',
      status: 403,
      error: 'action_token_mcp_only',
    });
    expect(accessTokenService.generateAccessToken).not.toHaveBeenCalled();
  });

  it('leaves non-Hub tokens untouched: a Twenty HS256 token and an API key', async () => {
    const { service, accessTokenService } = setup();
    const twentyToken = jwt.sign({ sub: 'user-1' }, 'test-secret-not-real');

    expect(await service.authenticateRest(twentyToken, DOMAIN_NU)).toEqual({
      kind: 'not_hub',
    });
    expect(
      await service.authenticateRest('twenty_api_key_not_real', DOMAIN_NU),
    ).toEqual({ kind: 'not_hub' });
    expect(accessTokenService.generateAccessToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stays off on REST when the Hub issuer is not configured', async () => {
    delete process.env.VERIDIAN_HUB_MCP_ISSUER;

    expect(await setup().service.authenticateRest(sign(), DOMAIN_NU)).toEqual({
      kind: 'not_hub',
    });
  });
});

describe('VeridianHubRestAuthMiddleware', () => {
  const run = async (
    authenticateRest: () => Promise<unknown>,
    authorization = 'Bearer hub-jwt',
  ) => {
    const middleware = new VeridianHubRestAuthMiddleware({
      authenticateRest: jest.fn(authenticateRest),
    } as never);
    const req = {
      headers: { authorization, host: `own.${FRONT_DOMAIN}` },
      body: {},
    } as unknown as Request;
    const json = jest.fn();
    const res = {
      status: jest.fn(() => ({ json })),
    } as unknown as Response;
    const next = jest.fn() as jest.MockedFunction<NextFunction>;

    await middleware.use(req, res, next);

    return { req, res, json, next };
  };

  it('swaps the Hub app token for the member Twenty token, then lets REST run', async () => {
    const { req, next } = await run(async () => ({
      kind: 'ok',
      accessToken: 'twenty',
      workspaceId: 'ws-own',
    }));

    expect(req.headers.authorization).toBe('Bearer twenty');
    expect(next).toHaveBeenCalledWith();
  });

  it('answers a refusal as plain JSON, never JSON-RPC', async () => {
    const { res, json, next } = await run(async () => ({
      kind: 'refused',
      status: 403,
      error: 'not_a_member',
      message: 'no membership',
    }));

    expect(res.status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({
      statusCode: 403,
      messages: ['no membership'],
      error: 'not_a_member',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('leaves non-Hub tokens untouched', async () => {
    const { req, next } = await run(async () => ({ kind: 'not_hub' }));

    expect(req.headers.authorization).toBe('Bearer hub-jwt');
    expect(next).toHaveBeenCalledWith();
  });

  it('hands an unexpected failure to the error path, never a hung request', async () => {
    const boom = new Error('database down');
    const { next, json } = await run(async () => {
      throw boom;
    });

    expect(next).toHaveBeenCalledWith(boom);
    expect(json).not.toHaveBeenCalled();
  });
});
