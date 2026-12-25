import { FileFolder } from 'twenty-shared/types';

import { FileUploadTargetService } from 'src/engine/core-modules/file/file-upload/services/file-upload-target.service';
import { FileUrlService } from 'src/engine/core-modules/file/file-url/file-url.service';
import { VeridianFileHostService } from 'src/engine/core-modules/veridian-file-host/services/veridian-file-host.service';

// 26/12/2026 : un enregistrement d'appel restait muet, « Failed to fetch » au téléchargement. La page d'un espace
// (veridian-4.crm.app…) ne lit, sous sa CSP 'self' et sans CORS sur /file, que les fichiers de son propre hôte.
const SERVER_URL = 'https://crm.app.veridian.site';
const ESPACES: Record<string, { subdomain: string; customDomain: string | null; isCustomDomainEnabled: boolean }> = {
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa': { subdomain: 'veridian-4', customDomain: null, isCustomDomainEnabled: false },
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb': { subdomain: 'client', customDomain: 'crm.client.fr', isCustomDomainEnabled: true },
};

const monter = () => {
  const config = {
    get: (cle: string) =>
      ({ SERVER_URL, FILE_TOKEN_EXPIRES_IN: '1d', STORAGE_S3_PRESIGNED_URL_EXPIRES_IN: 900 })[cle],
  };
  const hote = new VeridianFileHostService(
    { get: jest.fn(async (_cle: string, id: string) => ESPACES[id] ?? null) } as never,
    {
      buildWorkspaceURL: ({ workspace }: { workspace: (typeof ESPACES)[string] }) =>
        new URL(
          workspace.isCustomDomainEnabled && workspace.customDomain
            ? `https://${workspace.customDomain}`
            : `https://${workspace.subdomain}.crm.app.veridian.site`,
        ),
    } as never,
    config as never,
  );
  const jwt = { signAsyncOrThrow: jest.fn(async () => 'jeton') };

  return {
    urls: new FileUrlService(jwt as never, config as never, hote),
    envois: new FileUploadTargetService(
      { getPresignedUploadUrl: jest.fn(async () => undefined) } as never,
      jwt as never,
      config as never,
      hote,
    ),
  };
};

const hoteDe = (url: string) => new URL(url).host;

describe('un fichier se sert sur l’hôte de la page de son espace', () => {
  it('lecture : l’URL signée porte le sous-domaine de l’espace, pas SERVER_URL', async () => {
    const url = await monter().urls.signFileByIdUrl({
      fileId: 'f1',
      workspaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      fileFolder: FileFolder.FilesField,
    });

    expect(hoteDe(url)).toBe('veridian-4.crm.app.veridian.site');
    expect(url).toContain('/file/');
    expect(url).toContain('token=jeton');
  });

  it('lecture : un domaine personnalisé actif est l’hôte du fichier', async () => {
    const url = await monter().urls.signFileByIdUrl({
      fileId: 'f2',
      workspaceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      fileFolder: FileFolder.FilesField,
    });

    expect(hoteDe(url)).toBe('crm.client.fr');
  });

  it('un espace inconnu retombe sur SERVER_URL', async () => {
    const url = await monter().urls.signFileByIdUrl({
      fileId: 'f3',
      workspaceId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      fileFolder: FileFolder.FilesField,
    });

    expect(hoteDe(url)).toBe('crm.app.veridian.site');
  });

  it('envoi : l’adresse d’envoi porte l’hôte de l’espace', async () => {
    const cible = await monter().envois.buildUploadTarget({
      workspaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      fileId: 'f4',
      fileFolder: FileFolder.FilesField,
      applicationUniversalIdentifier: 'app',
      resourcePath: 'appel.ogg',
      contentType: 'audio/ogg',
      size: 10,
    });

    expect(hoteDe(cible.uploadUrl)).toBe('veridian-4.crm.app.veridian.site');
  });
});
