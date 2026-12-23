import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { In, IsNull, Not, Repository } from 'typeorm';

import { ApplicationRegistrationEntity } from 'src/engine/core-modules/application/application-registration/application-registration.entity';
import { ApplicationEntity } from 'src/engine/core-modules/application/application.entity';

export const APPS_DE_BASE_DELAI_MS = 90_000;
const APPS_DE_BASE_PAS_MS = 1_000;

export type AppsDeBase = { posees: boolean; manquantes: number; attenteMs: number };

type Options = {
  delaiMs?: number;
  pasMs?: number;
  attendre?: (ms: number) => Promise<void>;
  maintenant?: () => number;
};

// Un espace neuf n'est stable qu'une fois ses apps préinstallées posées : chaque installation change la version des
// métadonnées et vide les caches de lecture. Entrer avant, c'est attendre (23/12 : une requête /metadata de 42,7 s au
// premier passage). La version de l'app n'est écrite qu'après son manifeste appliqué (markInstallCompleted).
@Injectable()
export class VeridianAppsDeBaseService {
  private readonly logger = new Logger(VeridianAppsDeBaseService.name);

  constructor(
    @InjectRepository(ApplicationRegistrationEntity)
    private readonly registrationRepository: Repository<ApplicationRegistrationEntity>,
    @InjectRepository(ApplicationEntity)
    private readonly applicationRepository: Repository<ApplicationEntity>,
  ) {}

  async attendrePosees(workspaceId: string, options: Options = {}): Promise<AppsDeBase> {
    const delaiMs = options.delaiMs ?? APPS_DE_BASE_DELAI_MS;
    const pasMs = options.pasMs ?? APPS_DE_BASE_PAS_MS;
    const attendre = options.attendre ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const maintenant = options.maintenant ?? Date.now;
    const debut = maintenant();

    const attendues = (
      await this.registrationRepository.find({ where: { isPreInstalled: true }, select: { id: true } })
    ).map((registration) => registration.id);

    if (attendues.length === 0) {
      return { posees: true, manquantes: 0, attenteMs: 0 };
    }

    for (;;) {
      const posees = await this.applicationRepository.count({
        where: { workspaceId, applicationRegistrationId: In(attendues), version: Not(IsNull()) },
      });
      const manquantes = Math.max(attendues.length - posees, 0);
      const attenteMs = maintenant() - debut;

      if (manquantes === 0) {
        this.logger.log(`apps_de_base_posees workspace=${workspaceId} n=${attendues.length} attente_ms=${attenteMs}`);

        return { posees: true, manquantes, attenteMs };
      }

      if (attenteMs >= delaiMs) {
        this.logger.warn(`apps_de_base_en_retard workspace=${workspaceId} manquantes=${manquantes} attente_ms=${attenteMs}`);

        return { posees: false, manquantes, attenteMs };
      }

      await attendre(pasMs);
    }
  }
}
