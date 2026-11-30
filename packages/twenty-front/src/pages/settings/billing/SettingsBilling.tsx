import { billingState } from '@/client-config/states/billingState';
import { SettingsBillingContent } from '@/settings/billing/components/SettingsBillingContent';
import { SettingsBillingPageLayout } from '@/settings/billing/components/SettingsBillingPageLayout';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { Navigate } from 'react-router-dom';
import { SettingsPath } from 'twenty-shared/types';
import { getSettingsPath } from 'twenty-shared/utils';

export const SettingsBilling = () => {
  const billing = useAtomStateValue(billingState);

  // Veridian : sans facturation, la page rendait un écran blanc ; elle renvoie aux réglages généraux.
  if (billing?.isBillingEnabled !== true) {
    return <Navigate to={getSettingsPath(SettingsPath.General)} replace />;
  }

  return (
    <SettingsBillingPageLayout>
      <SettingsBillingContent />
    </SettingsBillingPageLayout>
  );
};
