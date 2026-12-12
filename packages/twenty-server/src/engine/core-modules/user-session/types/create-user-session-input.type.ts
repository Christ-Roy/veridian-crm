import { type UserSessionCreationOrigin } from 'src/engine/core-modules/user-session/types/user-session-creation-origin.type';
import { type AuthProviderEnum } from 'src/engine/core-modules/workspace/types/workspace.type';
import { type VeridianEmpruntMarque } from 'src/engine/core-modules/veridian-emprunt/types/veridian-emprunt-marque.type';

export type CreateUserSessionInput = {
  userId: string;
  workspaceId?: string | null;
  userWorkspaceId?: string | null;
  authProvider: AuthProviderEnum;
  isImpersonating?: boolean;
  impersonatorUserWorkspaceId?: string | null;
  impersonatedUserWorkspaceId?: string | null;
  userAgent?: string | null;
  ipAddress?: string | null;
  country?: string | null;
  region?: string | null;
  city?: string | null;
  origin: UserSessionCreationOrigin;
  // VER-263 : marque d'un emprunt du Hub (plafond de la session à expire_le, journal).
  emprunt?: VeridianEmpruntMarque | null;
};
