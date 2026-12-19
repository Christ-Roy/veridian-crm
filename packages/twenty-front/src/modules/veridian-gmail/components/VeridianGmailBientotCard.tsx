import { SettingsCard } from '@/settings/components/SettingsCard';
import { IconGoogle } from 'twenty-ui/icon';
import { useTheme } from 'twenty-ui/theme';

// Parente (19/12/2026) : la connexion Google native (lecture) est coupée, ses jetons mouraient à 7 jours. En attendant qu'elle
// passe par le Hub, la boîte se lit par IMAP ; l'envoi depuis Gmail passe déjà par le Hub (« Nouveau message »).
export const VeridianGmailBientotCard = () => {
  const theme = useTheme();

  return (
    <SettingsCard
      Icon={<IconGoogle size={theme.icon.size.md} />}
      title="Gmail : connexion directe bientôt"
      description="En attendant, reliez votre boîte par IMAP ci-dessous. Pour écrire depuis Gmail : « Nouveau message » sur une fiche, puis « Relier une boîte Gmail »."
      disabled
      soon
    />
  );
};
