// Veridian (12/12/2026) : entrer dans un AUTRE espace passe par l'emprunt du Hub (CONTRAT-HUB §6bis.8.3, VER-263),
// journalisé et borné à une heure, derrière une connexion récente au Hub. L'impersonation native de Twenty au niveau
// serveur exige une double authentification vérifiée à la connexion, que la connexion par le Hub ne passe jamais :
// le bouton restait bloqué. Dans le même espace, l'impersonation native (permission IMPERSONATE) reste inchangée.
export const shouldImpersonateThroughHub = ({
  currentWorkspaceId,
  targetWorkspaceId,
}: {
  currentWorkspaceId: string | undefined;
  targetWorkspaceId: string;
}): boolean => currentWorkspaceId !== targetWorkspaceId;

export const buildHubEmpruntUrl = (
  hubUrl: string | null,
  email: string | null | undefined,
): string | null => {
  if (
    hubUrl === null ||
    hubUrl === '' ||
    typeof email !== 'string' ||
    email.trim() === ''
  ) {
    return null;
  }

  let base: URL;

  try {
    base = new URL(hubUrl);
  } catch {
    return null;
  }

  if (base.protocol !== 'https:' && base.hostname !== 'localhost') {
    return null;
  }

  const url = new URL('/dashboard/admin/clients', base.origin);

  url.searchParams.set('q', email.trim());

  return url.toString();
};
