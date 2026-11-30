import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { IconAlertCircle } from 'twenty-ui/icon';
import { themeCssVariables } from 'twenty-ui/theme';

import {
  buildVeridianHubApiKeyUrl,
  buildVeridianHubConnectUrl,
} from '@/veridian-ia/utils/buildVeridianHubConnectUrl';
import { useVeridianLiensInstallation } from '@/veridian-ia/hooks/useVeridianLiensInstallation';

const StyledBox = styled.div`
  background: ${themeCssVariables.background.danger};
  border: 1px solid ${themeCssVariables.border.color.danger};
  border-radius: ${themeCssVariables.border.radius.md};
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  padding: ${themeCssVariables.spacing[2]} ${themeCssVariables.spacing[3]};
`;

const StyledContent = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[2]};
`;

const StyledMessage = styled.div`
  color: ${themeCssVariables.font.color.primary};
  font-size: ${themeCssVariables.font.size.sm};
`;

const StyledConnectButton = styled.a`
  align-self: flex-start;
  background: ${themeCssVariables.color.blue};
  border-radius: ${themeCssVariables.border.radius.sm};
  color: ${themeCssVariables.font.color.inverted};
  font-size: ${themeCssVariables.font.size.sm};
  font-weight: ${themeCssVariables.font.weight.medium};
  padding: ${themeCssVariables.spacing[1]} ${themeCssVariables.spacing[3]};
  text-decoration: none;
`;

const StyledDetails = styled.details`
  color: ${themeCssVariables.font.color.secondary};
  font-size: ${themeCssVariables.font.size.xs};
`;

const StyledDetailsLink = styled.a`
  color: ${themeCssVariables.font.color.secondary};
  display: inline-block;
  margin-top: ${themeCssVariables.spacing[1]};
`;

type AiChatConnectClaudeMessageProps = {
  // pas_de_branchement : le bouton « Connecter Claude ». initiative_utilisateur_requise : seulement la clé d'API.
  variant: 'pas_de_branchement' | 'initiative_utilisateur_requise';
};

export const AiChatConnectClaudeMessage = ({
  variant,
}: AiChatConnectClaudeMessageProps) => {
  const { t } = useLingui();
  const { hubUrl } = useVeridianLiensInstallation();

  const retour = window.location.href;
  const message =
    variant === 'pas_de_branchement'
      ? t`Aucune IA n'est branchée à ce compte Veridian.`
      : t`Cette action automatique demande une clé d'API.`;

  return (
    <StyledBox>
      <IconAlertCircle size={16} />
      <StyledContent>
        <StyledMessage>{message}</StyledMessage>
        {hubUrl !== null && variant === 'pas_de_branchement' && (
          <StyledConnectButton
            data-veridian-ia="connecter-claude"
            href={buildVeridianHubConnectUrl({ hubUrl, retour })}
          >
            Connecter Claude
          </StyledConnectButton>
        )}
        {hubUrl !== null && (
          <StyledDetails>
            <summary>Utiliser une clé d'API à la place</summary>
            <StyledDetailsLink
              href={buildVeridianHubApiKeyUrl({ hubUrl, retour })}
            >
              Utiliser une clé d'API à la place
            </StyledDetailsLink>
          </StyledDetails>
        )}
      </StyledContent>
    </StyledBox>
  );
};
