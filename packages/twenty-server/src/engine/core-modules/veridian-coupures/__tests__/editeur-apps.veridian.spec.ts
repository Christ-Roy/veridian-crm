import { readFileSync } from 'fs';
import { join } from 'path';

import { JwtTokenTypeEnum } from 'src/engine/core-modules/auth/types/jwt-token-type.enum';
import { isAppEditorRequestAllowedByVeridian } from 'src/engine/core-modules/veridian-coupures/is-app-editor-request-allowed-by-veridian.util';

const EDITEUR = '11111111-1111-4111-8111-111111111111';
const AUTRE = '22222222-2222-4222-8222-222222222222';

describe('publication de code d’app : jeton d’éditeur seul (Veridian, 30/11/2026)', () => {
  const avant = process.env.VERIDIAN_APP_EDITOR_API_KEY_IDS;

  beforeEach(() => {
    process.env.VERIDIAN_APP_EDITOR_API_KEY_IDS = EDITEUR;
  });

  afterAll(() => {
    process.env.VERIDIAN_APP_EDITOR_API_KEY_IDS = avant;
  });

  it('laisse passer la clé d’éditeur listée', () => {
    expect(
      isAppEditorRequestAllowedByVeridian({ tokenType: JwtTokenTypeEnum.API_KEY, apiKey: { id: EDITEUR } }),
    ).toBe(true);
  });

  it('refuse une autre clé d’API, même Admin (clé d’agent)', () => {
    expect(
      isAppEditorRequestAllowedByVeridian({ tokenType: JwtTokenTypeEnum.API_KEY, apiKey: { id: AUTRE } }),
    ).toBe(false);
  });

  it('refuse une session, une session d’emprunt et un client OAuth', () => {
    expect(isAppEditorRequestAllowedByVeridian({ tokenType: JwtTokenTypeEnum.ACCESS, user: {} })).toBe(false);
    expect(
      isAppEditorRequestAllowedByVeridian({
        tokenType: JwtTokenTypeEnum.ACCESS,
        user: {},
        impersonationContext: { impersonatorUserWorkspaceId: 'x' } as never,
      }),
    ).toBe(false);
    expect(
      isAppEditorRequestAllowedByVeridian({
        tokenType: JwtTokenTypeEnum.APPLICATION_ACCESS,
        application: { sourceType: 'OAUTH_ONLY' } as never,
      }),
    ).toBe(false);
  });

  it('refuse la clé d’éditeur portée avec un emprunt', () => {
    expect(
      isAppEditorRequestAllowedByVeridian({
        tokenType: JwtTokenTypeEnum.API_KEY,
        apiKey: { id: EDITEUR },
        impersonationContext: { impersonatorUserWorkspaceId: 'x' } as never,
      }),
    ).toBe(false);
  });

  it('ferme tout quand la variable est absente ou vide', () => {
    delete process.env.VERIDIAN_APP_EDITOR_API_KEY_IDS;
    expect(
      isAppEditorRequestAllowedByVeridian({ tokenType: JwtTokenTypeEnum.API_KEY, apiKey: { id: EDITEUR } }),
    ).toBe(false);
    process.env.VERIDIAN_APP_EDITOR_API_KEY_IDS = '';
    expect(
      isAppEditorRequestAllowedByVeridian({ tokenType: JwtTokenTypeEnum.API_KEY, apiKey: { id: EDITEUR } }),
    ).toBe(false);
  });
});

// Lecture des sources : importer les résolveurs tirerait tout le moteur d'apps dans ce test.
const APPLICATION = join(__dirname, '../../application');
const DEVELOPPEMENT = 'application-development/application-development.resolver.ts';
const ENREGISTREMENT = 'application-registration/application-registration.resolver.ts';

const gardesDe = (fichier: string, methode: string): string => {
  const source = readFileSync(join(APPLICATION, fichier), 'utf-8');
  const position = source.indexOf(`  async ${methode}(`);

  expect(position).toBeGreaterThan(-1);
  const precedente = source.lastIndexOf('  async ', position - 1);
  const decorateurs = source.slice(Math.max(precedente, 0), position);
  const debutGardes = decorateurs.lastIndexOf('@UseGuards(');

  expect(debutGardes).toBeGreaterThan(-1);

  return decorateurs.slice(debutGardes);
};

describe('garde d’éditeur posée sur chaque route qui dépose du code', () => {
  it.each([
    [DEVELOPPEMENT, 'createDevelopmentApplication'],
    [DEVELOPPEMENT, 'syncApplication'],
    [DEVELOPPEMENT, 'uploadApplicationFile'],
    [DEVELOPPEMENT, 'createApplicationFileUploads'],
    [DEVELOPPEMENT, 'completeApplicationFileUploads'],
    [ENREGISTREMENT, 'completeAppTarballUpload'],
    [ENREGISTREMENT, 'uploadAppTarball'],
  ])('%s %s', (fichier, methode) => {
    expect(gardesDe(fichier, methode)).toContain('VeridianAppEditorGuard');
  });
});
