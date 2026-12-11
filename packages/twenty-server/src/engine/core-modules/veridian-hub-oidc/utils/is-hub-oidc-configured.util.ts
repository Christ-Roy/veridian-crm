// Le fournisseur OIDC est branché quand ses trois réglages sont posés (variables du job Nomad). Tant qu'il manque
// l'un d'eux, le bouton retombe sur le rebond HMAC (CONTRAT-HUB §6bis.8) : aucune coupure.
export type HubOidcSettings = {
  issuer: string;
  clientId: string;
  clientSecret: string;
};

export const readHubOidcSettings = (
  env: NodeJS.ProcessEnv,
): HubOidcSettings | null => {
  const issuer = env.HUB_OIDC_ISSUER?.trim() ?? '';
  const clientId = env.HUB_OIDC_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.HUB_OIDC_CLIENT_SECRET?.trim() ?? '';

  return issuer && clientId && clientSecret
    ? { issuer, clientId, clientSecret }
    : null;
};

export const isHubOidcConfigured = (env: NodeJS.ProcessEnv): boolean =>
  readHubOidcSettings(env) !== null;
