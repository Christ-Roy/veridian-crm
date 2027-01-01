import { render, screen } from '@testing-library/react';
import { Provider as JotaiProvider } from 'jotai';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SettingsPath } from 'twenty-shared/types';
import { getSettingsPath } from 'twenty-shared/utils';

import { currentUserState } from '@/auth/states/currentUserState';
import {
  jotaiStore,
  resetJotaiStore,
} from '@/ui/utilities/state/jotai/jotaiStore';
import { VeridianApplicationsRoute } from '@/veridian-apps/components/VeridianApplicationsRoute';

const ouvrirCatalogue = (canAccessFullAdminPanel: boolean) => {
  jotaiStore.set(currentUserState.atom, {
    id: 'u',
    email: 'client@exemple.fr',
    canAccessFullAdminPanel,
  } as never);

  render(
    <JotaiProvider store={jotaiStore}>
      <MemoryRouter
        initialEntries={[getSettingsPath(SettingsPath.Applications)]}
      >
        <Routes>
          <Route element={<VeridianApplicationsRoute />}>
            <Route
              path={getSettingsPath(SettingsPath.Applications)}
              element={<p>catalogue</p>}
            />
          </Route>
          <Route
            path={getSettingsPath(SettingsPath.VeridianIa)}
            element={<p>relier mon IA</p>}
          />
        </Routes>
      </MemoryRouter>
    </JotaiProvider>,
  );
};

describe('catalogue d’apps (Robert, 01/01/2027)', () => {
  beforeEach(() => resetJotaiStore());

  it('un client arrive sur la page de son IA, jamais sur le catalogue', () => {
    ouvrirCatalogue(false);

    expect(screen.queryByText('catalogue')).toBeNull();
    expect(screen.getByText('relier mon IA')).toBeTruthy();
  });

  it('un administrateur de l’instance garde le catalogue', () => {
    ouvrirCatalogue(true);

    expect(screen.getByText('catalogue')).toBeTruthy();
  });
});
