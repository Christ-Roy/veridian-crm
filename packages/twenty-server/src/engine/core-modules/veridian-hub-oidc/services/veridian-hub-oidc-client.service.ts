import { Injectable } from '@nestjs/common';

import { Client, generators, Issuer, type TokenSet } from 'openid-client';

import { HUB_OIDC_SCOPE } from 'src/engine/core-modules/veridian-hub-oidc/constants/veridian-hub-oidc.constant';
import {
  type HubLogoutTokenKeys,
  verifyHubLogoutToken,
} from 'src/engine/core-modules/veridian-hub-oidc/utils/verifier-logout-token.util';
import {
  type HubOidcSettings,
  readHubOidcSettings,
} from 'src/engine/core-modules/veridian-hub-oidc/utils/is-hub-oidc-configured.util';

const JWKS_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

export type HubClaims = Record<string, unknown> & { sub: string };

// Client OIDC du Hub. La bibliothèque certifiée (openid-client) fait la découverte, le code + PKCE, et vérifie
// l'id_token (signature ES256, iss, aud, exp, nonce, state). Ce service ne sait rien des cookies ni de la base.
@Injectable()
export class VeridianHubOidcClientService {
  private issuerPromise: Promise<Issuer<Client>> | undefined;
  private jwks: { keys: HubLogoutTokenKeys; fetchedAt: number } | undefined;

  settings(): HubOidcSettings {
    const settings = readHubOidcSettings(process.env);

    if (!settings) {
      throw new Error('hub_oidc_not_configured');
    }

    return settings;
  }

  // Découverte mise en cache. Un échec n'est pas gardé : le prochain appel réessaie.
  private discover(): Promise<Issuer<Client>> {
    this.issuerPromise ??= Issuer.discover(this.settings().issuer).catch(
      (error: unknown) => {
        this.issuerPromise = undefined;
        throw error;
      },
    );

    return this.issuerPromise;
  }

  private async client(redirectUri: string): Promise<Client> {
    const { clientId, clientSecret } = this.settings();
    const issuer = await this.discover();
    const methods = issuer.metadata.token_endpoint_auth_methods_supported ?? [];

    return new issuer.Client({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uris: [redirectUri],
      response_types: ['code'],
      id_token_signed_response_alg: 'ES256',
      token_endpoint_auth_method: methods.includes('client_secret_basic')
        ? 'client_secret_basic'
        : 'client_secret_post',
    });
  }

  newTransaction() {
    const verifier = generators.codeVerifier();

    return {
      state: generators.state(),
      nonce: generators.nonce(),
      verifier,
      challenge: generators.codeChallenge(verifier),
    };
  }

  // `silencieux` = prompt=none : aucun écran, le Hub répond login_required si aucune session.
  async authorizationUrl(params: {
    redirectUri: string;
    state: string;
    nonce: string;
    challenge: string;
    silencieux: boolean;
  }): Promise<string> {
    const client = await this.client(params.redirectUri);

    return client.authorizationUrl({
      scope: HUB_OIDC_SCOPE,
      state: params.state,
      nonce: params.nonce,
      code_challenge: params.challenge,
      code_challenge_method: 'S256',
      ...(params.silencieux ? { prompt: 'none' } : {}),
    });
  }

  // Échange le code. Lève si la bibliothèque refuse state, PKCE, nonce, signature ou revendications de l'id_token.
  async exchangeCode(params: {
    redirectUri: string;
    query: Record<string, unknown>;
    state: string;
    nonce: string;
    verifier: string;
  }): Promise<{ claims: HubClaims; idToken: string | undefined }> {
    const client = await this.client(params.redirectUri);
    const tokens: TokenSet = await client.callback(
      params.redirectUri,
      params.query as Record<string, string>,
      {
        state: params.state,
        nonce: params.nonce,
        code_verifier: params.verifier,
        response_type: 'code',
      },
    );

    const claims = tokens.claims() as HubClaims;

    return { claims, idToken: tokens.id_token };
  }

  async endSessionUrl(idTokenHint: string, postLogoutRedirectUri: string, clientId: string): Promise<string> {
    const issuer = await this.discover();
    const endpoint = issuer.metadata.end_session_endpoint;

    if (!endpoint) {
      throw new Error('end_session_endpoint absent de la découverte');
    }

    const url = new URL(endpoint);

    url.searchParams.set('id_token_hint', idTokenHint);
    url.searchParams.set('post_logout_redirect_uri', postLogoutRedirectUri);
    url.searchParams.set('client_id', clientId);

    return url.toString();
  }

  // Clés publiques du Hub (JWKS), en cache. `force` relit le JWKS (clé inconnue : rotation).
  async logoutKeys(force: boolean): Promise<HubLogoutTokenKeys> {
    if (!force && this.jwks && Date.now() - this.jwks.fetchedAt < JWKS_TTL_MS) {
      return this.jwks.keys;
    }

    const issuer = await this.discover();
    const uri = issuer.metadata.jwks_uri;

    if (!uri) {
      throw new Error('jwks_uri absent de la découverte');
    }

    const response = await fetch(uri, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });

    if (!response.ok) {
      throw new Error(`jwks ${response.status}`);
    }

    const body = (await response.json()) as { keys?: HubLogoutTokenKeys };
    const keys = Array.isArray(body.keys) ? body.keys : [];

    this.jwks = { keys, fetchedAt: Date.now() };

    return keys;
  }

  // Vérifie un logout_token (ES256, iss, aud, iat, events, jti). Le JWKS n'est relu qu'une fois, si la clé est inconnue.
  async verifyLogoutToken(token: string) {
    const { clientId } = this.settings();
    const issuer = (await this.discover()).metadata.issuer;
    const kid = this.kidOf(token);
    let keys = await this.logoutKeys(false);

    if (kid !== undefined && !keys.some((key) => key.kid === kid)) {
      keys = await this.logoutKeys(true);
    }

    return verifyHubLogoutToken(token, { issuer, audience: clientId, keys });
  }

  private kidOf(token: string): string | undefined {
    try {
      const [header] = token.split('.');
      const parsed = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as { kid?: unknown };

      return typeof parsed.kid === 'string' ? parsed.kid : undefined;
    } catch {
      return undefined;
    }
  }
}
