import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { isGoogleCalendarEnabledState } from '@/client-config/states/isGoogleCalendarEnabledState';
import { isGoogleMessagingEnabledState } from '@/client-config/states/isGoogleMessagingEnabledState';
import { isImapSmtpCaldavEnabledState } from '@/client-config/states/isImapSmtpCaldavEnabledState';
import { SettingsAccountsListEmptyStateCard } from '@/settings/accounts/components/SettingsAccountsListEmptyStateCard';
import { getJestMetadataAndApolloMocksWrapper } from '~/testing/jest/getJestMetadataAndApolloMocksWrapper';

jest.mock('@/settings/accounts/hooks/useTriggerApiOAuth', () => ({
  useTriggerApisOAuth: () => ({ triggerApisOAuth: jest.fn() }),
}));

const afficher = (google: boolean) =>
  render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <SettingsAccountsListEmptyStateCard />
      </MemoryRouter>
    </I18nProvider>,
    {
      wrapper: getJestMetadataAndApolloMocksWrapper({
        onInitializeJotaiStore: (store) => {
          store.set(isGoogleMessagingEnabledState.atom, google);
          store.set(isGoogleCalendarEnabledState.atom, google);
          store.set(isImapSmtpCaldavEnabledState.atom, true);
        },
      }),
    },
  );

// Parente (19/12/2026) : connexion Google native coupée par configuration (jetons morts à 7 jours), IMAP proposé à la place.
describe('Connexion Google native coupée (Veridian)', () => {
  it('annonce la connexion Gmail directe pour bientôt, sans bouton Google natif', () => {
    afficher(false);

    expect(screen.getByText('Gmail : connexion directe bientôt')).toBeInTheDocument();
    expect(screen.queryByText('Connect with Google')).not.toBeInTheDocument();
    expect(screen.getByText('Connect via IMAP/SMTP')).toBeInTheDocument();
  });

  it('ne s’affiche pas si la connexion native est rallumée', () => {
    afficher(true);

    expect(screen.queryByText('Gmail : connexion directe bientôt')).not.toBeInTheDocument();
    expect(screen.getByText('Connect with Google')).toBeInTheDocument();
  });
});
