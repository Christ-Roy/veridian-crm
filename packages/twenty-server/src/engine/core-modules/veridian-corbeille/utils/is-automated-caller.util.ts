import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { classifyWorkspaceAuthContext } from 'src/engine/guards/utils/classify-workspace-auth-context.util';

const AUTOMATED_REQUESTS = new WeakSet<object>();

// A Hub token becomes the member's own session token: only the request still knows a program is calling.
export const markRequestAsAutomated = (request: object): void => {
  AUTOMATED_REQUESTS.add(request);
};

export const isRequestAutomated = (request: object): boolean =>
  AUTOMATED_REQUESTS.has(request);

// Une clé d'API, un client OAuth ou un appel passé par le Hub : un programme, souvent une IA. Une personne devant son écran,
// une app installée par nous et le système gardent l'effacement immédiat.
export const isAutomatedCaller = (
  authContext: WorkspaceAuthContext,
): boolean => {
  if (authContext.type === 'user' && authContext.isAutomated === true) {
    return true;
  }

  const kind = classifyWorkspaceAuthContext(authContext)?.kind;

  return kind === 'apiKey' || kind === 'oauthClient';
};
