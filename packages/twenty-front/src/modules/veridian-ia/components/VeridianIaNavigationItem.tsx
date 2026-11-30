import { NavigationDrawerItem } from '@/ui/navigation/navigation-drawer/components/NavigationDrawerItem';
import { NavigationDrawerSection } from '@/ui/navigation/navigation-drawer/components/NavigationDrawerSection';
import { useVeridianLiensInstallation } from '@/veridian-ia/hooks/useVeridianLiensInstallation';
import { buildVeridianHubConnectUrl } from '@/veridian-ia/utils/buildVeridianHubConnectUrl';
import { useLingui } from '@lingui/react/macro';
import { IconPlug } from 'twenty-ui/icon';

// Shown only once the Hub links are known: never an entry that leads to an empty page.
export const VeridianIaNavigationItem = () => {
  const { t } = useLingui();
  const { etat, hubUrl } = useVeridianLiensInstallation();

  if (etat !== 'pret' || hubUrl === null) {
    return null;
  }

  return (
    <NavigationDrawerSection>
      {/* « Connecter Claude » : le parcours du Hub, ouvert dans un nouvel onglet (CONTRAT-HUB §5.24.2) */}
      <div data-veridian-ia="connecter-claude">
        <NavigationDrawerItem
          label={t`Connecter Claude`}
          to={buildVeridianHubConnectUrl({
            hubUrl,
            retour: window.location.href,
          })}
          Icon={IconPlug}
        />
      </div>
    </NavigationDrawerSection>
  );
};
