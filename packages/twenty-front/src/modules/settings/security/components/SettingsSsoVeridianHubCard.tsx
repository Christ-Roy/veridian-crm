import { SettingsOptionCardContentButton } from '@/settings/components/SettingsOptions/SettingsOptionCardContentButton';
import { useLingui } from '@lingui/react/macro';
import { IconCheck } from 'twenty-ui/icon';
import { Card } from 'twenty-ui/primitives/surfaces';

// Veridian : la connexion unique passe par le Veridian Hub. Actif pour tous les membres, rien à configurer.
export const SettingsSsoVeridianHubCard = () => {
  const { t } = useLingui();

  return (
    <Card.Root>
      <SettingsOptionCardContentButton
        Icon={IconCheck}
        title={t`Veridian Hub sign-in`}
        description={t`Single sign-on goes through the Veridian Hub. It is active for all members and needs no setup.`}
      />
    </Card.Root>
  );
};
