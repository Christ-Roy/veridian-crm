import { i18n } from '@lingui/core';
import { act, renderHook, waitFor } from '@testing-library/react';

import { useVeridianBoitesGmail } from '@/veridian-gmail/hooks/useVeridianBoitesGmail';

const mockRefetchQueries = jest.fn().mockResolvedValue(undefined);
const mockClient = { refetchQueries: mockRefetchQueries };

jest.mock('@apollo/client/react', () => ({
  ...jest.requireActual('@apollo/client/react'),
  useApolloClient: () => mockClient,
}));

jest.mock('twenty-ui/components/feedback', () => ({
  ...jest.requireActual('twenty-ui/components/feedback'),
  useToast: () => ({ enqueueToast: jest.fn() }),
}));

const ouvrirDepuis = async (locale: string) => {
  i18n.load(locale, {});
  i18n.activate(locale);
  const { result, unmount } = renderHook(() => useVeridianBoitesGmail());

  await waitFor(() => expect(result.current.etat?.configure).toBe(true));
  act(() => result.current.connecter());
  const adresse = new URL(String(jest.mocked(window.open).mock.calls[0][0]));

  unmount();

  return adresse;
};

describe('Relier une boîte Gmail : langue de l’écran Google', () => {
  const fetchInitial = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        configure: true,
        hub: 'https://hub.exemple.test',
        limite: null,
        boites: [],
      }),
    });
    jest.spyOn(window, 'open').mockReturnValue({ closed: false } as Window);
  });

  afterEach(() => {
    global.fetch = fetchInitial;
    jest.restoreAllMocks();
  });

  it('demande le français quand l’interface est en français', async () => {
    const adresse = await ouvrirDepuis('fr-FR');

    expect(adresse.origin + adresse.pathname).toBe(
      'https://hub.exemple.test/api/gmail/connect',
    );
    expect(adresse.searchParams.get('hl')).toBe('fr');
    expect(adresse.searchParams.get('return')).toMatch(
      /^https?:\/\/.+\/veridian\/gmail\/retour$/,
    );
  });

  it('ne demande aucune langue quand l’interface est en anglais', async () => {
    const adresse = await ouvrirDepuis('en');

    expect(adresse.searchParams.has('hl')).toBe(false);
    expect(adresse.searchParams.get('return')).toMatch(
      /\/veridian\/gmail\/retour$/,
    );
  });
});
