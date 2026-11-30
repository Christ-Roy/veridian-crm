import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { render, screen } from '@testing-library/react';
import { SOURCE_LOCALE } from 'twenty-shared/translations';

import { AiChatConnectClaudeMessage } from '@/ai/components/AiChatConnectClaudeMessage';
import { AiChatErrorRenderer } from '@/ai/components/AiChatErrorRenderer';
import { createAiChatCodedError } from '@/ai/utils/createAiChatCodedError';
import {
  buildVeridianHubApiKeyUrl,
  buildVeridianHubConnectUrl,
} from '@/veridian-ia/utils/buildVeridianHubConnectUrl';
import { messages } from '~/locales/generated/en';

i18n.load({ [SOURCE_LOCALE]: messages });
i18n.activate(SOURCE_LOCALE);

let mockHubUrl: string | null = 'https://hub.test/';

jest.mock('@/ai/hooks/useRetryChatMessage', () => ({
  useRetryChatMessage: () => ({ retryChatMessage: jest.fn() }),
}));

jest.mock('@/ai/hooks/useCanRetryCurrentAiChatTurn', () => ({
  useCanRetryCurrentAiChatTurn: () => false,
}));

jest.mock('@/veridian-ia/hooks/useVeridianLiensInstallation', () => ({
  useVeridianLiensInstallation: () => ({
    liens: null,
    etat: 'pret',
    hubUrl: mockHubUrl,
  }),
}));

const rendre = (variant: 'pas_de_branchement' | 'initiative_utilisateur_requise') =>
  render(
    <I18nProvider i18n={i18n}>
      <AiChatConnectClaudeMessage variant={variant} />
    </I18nProvider>,
  );

describe('AiChatConnectClaudeMessage (VER-278)', () => {
  beforeEach(() => {
    mockHubUrl = 'https://hub.test/';
  });

  it('pas_de_branchement : le bouton « Connecter Claude » porte la marque et le lien du Hub', () => {
    const { container } = rendre('pas_de_branchement');
    const bouton = container.querySelector('[data-veridian-ia="connecter-claude"]');
    const retour = encodeURIComponent(window.location.href);

    expect(bouton).not.toBeNull();
    expect(bouton?.textContent).toBe('Connecter Claude');
    expect(bouton?.getAttribute('href')).toBe(
      `https://hub.test/dashboard/ia?connecter=claude&app=crm&retour=${retour}`,
    );
    expect(screen.getByText("Aucune IA n'est branchée à ce compte Veridian.")).toBeTruthy();
  });

  it('pas_de_branchement : la clé d’API reste en option repliée, avec son propre lien', () => {
    const { container } = rendre('pas_de_branchement');
    const details = container.querySelector('details');
    const retour = encodeURIComponent(window.location.href);

    expect(details?.querySelector('summary')?.textContent).toBe("Utiliser une clé d'API à la place");
    expect(details?.querySelector('a')?.getAttribute('href')).toBe(
      `https://hub.test/dashboard/ia?cle=1&app=crm&retour=${retour}`,
    );
  });

  it('initiative_utilisateur_requise : seulement le lien de clé d’API, jamais le bouton', () => {
    const { container } = rendre('initiative_utilisateur_requise');

    expect(container.querySelector('[data-veridian-ia="connecter-claude"]')).toBeNull();
    expect(screen.getByText("Cette action automatique demande une clé d'API.")).toBeTruthy();
    expect(container.querySelector('details a')).not.toBeNull();
  });

  it('une erreur pas_de_branchement reçue du flux rend le bouton, sans le message générique', () => {
    const { container } = render(
      <I18nProvider i18n={i18n}>
        <AiChatErrorRenderer
          error={createAiChatCodedError("Aucune IA n'est branchée à ce compte Veridian.", 'pas_de_branchement')}
        />
      </I18nProvider>,
    );

    expect(container.querySelector('[data-veridian-ia="connecter-claude"]')).not.toBeNull();
    expect(screen.queryByText('Failed to get response')).toBeNull();
  });

  it('sans base du Hub, aucun lien : jamais une adresse inventée', () => {
    mockHubUrl = null;
    const { container } = rendre('pas_de_branchement');

    expect(container.querySelector('a')).toBeNull();
  });

  it('les URL gardent la base du Hub sans barre finale et encodent le retour', () => {
    expect(buildVeridianHubConnectUrl({ hubUrl: 'https://hub.test//', retour: 'https://crm.test/x?y=1' })).toBe(
      'https://hub.test/dashboard/ia?connecter=claude&app=crm&retour=https%3A%2F%2Fcrm.test%2Fx%3Fy%3D1',
    );
    expect(buildVeridianHubApiKeyUrl({ hubUrl: 'https://hub.test', retour: 'https://crm.test/' })).toBe(
      'https://hub.test/dashboard/ia?cle=1&app=crm&retour=https%3A%2F%2Fcrm.test%2F',
    );
  });
});
