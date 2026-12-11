// Faux fournisseur OIDC pour les specs : découverte, JWKS, endpoint de jeton (vérifie le PKCE S256 comme le vrai Hub).
// Écoute sur 127.0.0.1 seulement. Les clés sont générées à chaque test.
import { createHash, generateKeyPairSync, type KeyObject, type JsonWebKey, sign } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';

export type EcKey = { privateKey: KeyObject; jwk: JsonWebKey & { kid: string } };

export const makeEcKey = (kid: string): EcKey => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' }) as JsonWebKey;

  return { privateKey, jwk: { ...jwk, kid, alg: 'ES256', use: 'sig' } as JsonWebKey & { kid: string } };
};

export const signJws = (key: EcKey, payload: Record<string, unknown>, typ?: string): string => {
  const header = { alg: 'ES256', kid: key.jwk.kid, ...(typ ? { typ } : {}) };
  const data = `${Buffer.from(JSON.stringify(header)).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  const signature = sign('sha256', Buffer.from(data), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });

  return `${data}.${signature.toString('base64url')}`;
};

export const pkceChallengeOf = (verifier: string) =>
  createHash('sha256').update(verifier).digest('base64url');

export type FakeHub = {
  url: string;
  key: EcKey;
  // Revendications de l'id_token renvoyé au prochain échange (écrasent les valeurs par défaut).
  idClaims: Record<string, unknown>;
  // Nonce et challenge attendus au jeton ; l'id_token porte ce nonce, sauf si idClaims le remplace.
  expected: { challenge?: string; nonce?: string };
  tokenCalls: number;
  close: () => Promise<void>;
};

const readBody = (request: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    let data = '';

    request.on('data', (chunk: Buffer) => {
      data += chunk.toString('utf8');
    });
    request.on('end', () => resolve(data));
  });

const send = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
};

export const startFakeHub = async (clientId: string, signingKey?: EcKey): Promise<FakeHub> => {
  const key = makeEcKey('hub-test');
  const signer = signingKey ?? key;
  const hub = {} as FakeHub;
  let base = '';

  const server: Server = createServer((request, response) => {
    void (async () => {
      const path = (request.url ?? '').split('?')[0];

      if (path === '/.well-known/openid-configuration') {
        return send(response, 200, {
          issuer: base,
          authorization_endpoint: `${base}/auth`,
          token_endpoint: `${base}/token`,
          jwks_uri: `${base}/jwks`,
          end_session_endpoint: `${base}/session/end`,
          token_endpoint_auth_methods_supported: ['client_secret_basic'],
          id_token_signing_alg_values_supported: ['ES256'],
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          authorization_response_iss_parameter_supported: true,
        });
      }

      if (path === '/jwks') {
        return send(response, 200, { keys: [key.jwk] });
      }

      if (path === '/token' && request.method === 'POST') {
        hub.tokenCalls += 1;
        const form = new URLSearchParams(await readBody(request));
        const verifier = form.get('code_verifier') ?? '';

        if (form.get('code') !== 'code-ok' || pkceChallengeOf(verifier) !== hub.expected.challenge) {
          return send(response, 400, { error: 'invalid_grant' });
        }

        const now = Math.floor(Date.now() / 1000);
        const claims = {
          iss: base,
          aud: clientId,
          sub: '11111111-2222-4333-8444-555555555555',
          iat: now,
          exp: now + 600,
          nonce: hub.expected.nonce,
          email: 'compte-test@example.com',
          email_verified: true,
          veridian_orgs: [],
          ...hub.idClaims,
        };

        return send(response, 200, {
          access_token: 'access-test',
          token_type: 'Bearer',
          expires_in: 600,
          id_token: signJws({ ...signer, jwk: signer.jwk }, claims),
        });
      }

      send(response, 404, { error: 'not_found' });
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  base = `http://127.0.0.1:${port}`;
  hub.url = base;
  hub.key = key;
  hub.idClaims = {};
  hub.expected = {};
  hub.tokenCalls = 0;
  hub.close = () => new Promise<void>((resolve) => server.close(() => resolve()));

  return hub;
};
