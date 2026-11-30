import { isDefined } from 'twenty-shared/utils';

import { classifyAuthPrincipal } from 'src/engine/guards/utils/classify-auth-principal.util';

// Veridian (30/11/2026, chasse RCE) : écrire du code d'app (synchronisation de développement, dépôt d'un tarball,
// enregistrement) est réservé aux clés d'API listées dans VERIDIAN_APP_EDITOR_API_KEY_IDS = "<apiKeyId>,…", un jeton
// d'éditeur rangé au coffre. Sessions (emprunt compris), clients OAuth, jetons d'app et autres clés sont refusés.
// Variable absente ou vide : personne ne publie (fermé par défaut).
const parseEditorApiKeyIds = (raw: string | undefined): Set<string> =>
  new Set(
    (raw ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => /^[0-9a-f-]{36}$/.test(entry)),
  );

type EditorRequest = Parameters<typeof classifyAuthPrincipal>[0] & {
  apiKey?: { id?: string } | null;
};

export const isAppEditorRequestAllowedByVeridian = (
  request: EditorRequest,
): boolean => {
  if (classifyAuthPrincipal(request)?.kind !== 'apiKey') {
    return false;
  }

  const apiKeyId = request.apiKey?.id;

  return (
    isDefined(apiKeyId) &&
    parseEditorApiKeyIds(process.env.VERIDIAN_APP_EDITOR_API_KEY_IDS).has(
      apiKeyId.toLowerCase(),
    )
  );
};
