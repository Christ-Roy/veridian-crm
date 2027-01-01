jest.mock('src/engine/core-modules/application/application.service', () => ({
  ApplicationService: class {},
}));
jest.mock(
  'src/engine/core-modules/file-storage/services/file-storage.service',
  () => ({ FileStorageService: class {} }),
);
jest.mock('src/engine/core-modules/file/file-url/file-url.service', () => ({
  FileUrlService: class {},
}));
jest.mock('src/engine/core-modules/dpa/entities/dpa-agreement.entity', () => ({
  DpaAgreementEntity: class {},
}));
jest.mock('src/engine/core-modules/dpa/services/dpa-region.service', () => ({
  DpaRegionService: class {},
}));
jest.mock('src/engine/core-modules/dpa/pdf/render-dpa-to-pdf.util', () => ({
  renderDpaToPdfBuffer: jest.fn(async () => Buffer.from('pdf')),
}));

import { BadRequestException } from '@nestjs/common';

import { DpaRegion } from 'src/engine/core-modules/dpa/enums/dpa-region.enum';
import { DpaService } from 'src/engine/core-modules/dpa/services/dpa.service';

// L'hébergeur, c'est Veridian : le contrat de sous-traitance pré-signé par Twenty ne vaut rien ici et ne se génère pas.
const monter = () => {
  const ecrire = jest.fn();
  const service = Object.assign(Object.create(DpaService.prototype), {
    dpaRegionService: { getRegionForWorkspace: () => DpaRegion.EU },
    dpaAgreementRepository: { save: ecrire, insert: ecrire, create: ecrire },
    fileStorageService: { writeFile: ecrire },
    applicationService: {
      findWorkspaceTwentyStandardAndCustomApplicationOrThrow: async () => ({
        workspaceCustomFlatApplication: { universalIdentifier: 'app' },
      }),
    },
    // Ce que lisait l'amont : plusieurs espaces sur l'instance, comme chez nous.
    twentyConfigService: { get: () => true },
  }) as DpaService;

  return { service, ecrire };
};

describe('contrat de données de Twenty (Veridian)', () => {
  it('refuse de signer, sans rien écrire', async () => {
    const { service, ecrire } = monter();

    await expect(
      service.generateSignedDpa({
        workspace: { id: 'ws' },
        userId: 'u',
        userEmail: 'personne@example.com',
        input: {
          customerLegalEntityName: 'Client',
          signatoryName: 'Personne',
          signatoryTitle: 'Gérance',
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ecrire).not.toHaveBeenCalled();
  });

  it('l aperçu dit que ce contrat ne s applique pas', () => {
    expect(
      monter().service.getPreviewForWorkspace({ id: 'ws' }).notice,
    ).toBeTruthy();
  });
});
