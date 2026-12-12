import { useState } from 'react';

import { useMutation } from '@apollo/client/react';
import { AppPath } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';

import { useImpersonationSession } from '@/auth/hooks/useImpersonationSession';
import { currentUserState } from '@/auth/states/currentUserState';
import { currentWorkspaceState } from '@/auth/states/currentWorkspaceState';
import { useRedirectToWorkspaceDomain } from '@/domain-manager/hooks/useRedirectToWorkspaceDomain';
import {
  buildHubEmpruntUrl,
  shouldImpersonateThroughHub,
} from '@/veridian-emprunt/utils/buildHubEmpruntUrl';
import { useVeridianLiensInstallation } from '@/veridian-ia/hooks/useVeridianLiensInstallation';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { useToast } from 'twenty-ui/components/feedback';
import { ImpersonateDocument } from '~/generated-metadata/graphql';
import { getWorkspaceUrl } from '~/utils/getWorkspaceUrl';
import { useLingui } from '@lingui/react/macro';

export const useHandleImpersonate = () => {
  const { t } = useLingui();
  const currentUser = useAtomStateValue(currentUserState);
  const currentWorkspace = useAtomStateValue(currentWorkspaceState);
  const { enqueueToast } = useToast();
  const { startImpersonating } = useImpersonationSession();
  const { redirectToWorkspaceDomain } = useRedirectToWorkspaceDomain();
  const [impersonate] = useMutation(ImpersonateDocument);
  const { hubUrl } = useVeridianLiensInstallation();
  const [impersonatingUserId, setImpersonatingUserId] = useState<string | null>(
    null,
  );

  const handleImpersonate = async (
    userId: string,
    workspaceId: string,
    email?: string | null,
  ) => {
    if (!isDefined(currentUser?.id) || userId === currentUser.id) {
      enqueueToast({
        status: 'error',
        children: t`You cannot impersonate your own account`,
      });

      return;
    }

    // Veridian : un autre espace s'ouvre par l'emprunt du Hub (journalisé, borné), voir buildHubEmpruntUrl.
    if (
      shouldImpersonateThroughHub({
        currentWorkspaceId: currentWorkspace?.id,
        targetWorkspaceId: workspaceId,
      })
    ) {
      const url = buildHubEmpruntUrl(hubUrl, email);

      if (url === null) {
        // Même message que l'erreur native (identifiant lingui « {0} » inchangé, aucune traduction à ajouter).
        const error = { message: 'Veridian Hub' };

        enqueueToast({
          status: 'error',
          children: t`Failed to impersonate user. ${error.message}`,
        });

        return;
      }

      window.open(url, '_blank', 'noopener');

      return;
    }

    setImpersonatingUserId(userId);

    await impersonate({
      variables: { userId, workspaceId },
      onCompleted: async (data) => {
        const { loginToken, workspace } = data.impersonate;
        const isCurrentWorkspace = workspace.id === currentWorkspace?.id;

        if (isCurrentWorkspace) {
          await startImpersonating(loginToken.token);

          return;
        }

        return redirectToWorkspaceDomain(
          getWorkspaceUrl(workspace.workspaceUrls),
          AppPath.Verify,
          { loginToken: loginToken.token },
          '_blank',
        );
      },
      onError: (error) => {
        enqueueToast({
          status: 'error',
          children: t`Failed to impersonate user. ${error.message}`,
        });
      },
    }).finally(() => {
      setImpersonatingUserId(null);
    });
  };

  return { handleImpersonate, impersonatingUserId };
};
