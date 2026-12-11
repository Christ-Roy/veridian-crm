import { resolve, sep } from 'path';

import * as tar from 'tar';

import {
  ApplicationException,
  ApplicationExceptionCode,
} from 'src/engine/core-modules/application/application.exception';

export const MAX_EXTRACTED_SIZE_BYTES = 500 * 1024 * 1024;

// tar 8 : tar.x({ file }) est asynchrone et renvoie une promesse. Les gardes restent celles de tar 7 :
// liens (symboliques et physiques) refusés, chemin hors de la cible refusé (../ et absolu), taille bornée.
export const extractTarballSecurely = async ({
  tarballPath,
  targetDir,
  maxExtractedSizeBytes = MAX_EXTRACTED_SIZE_BYTES,
}: {
  tarballPath: string;
  targetDir: string;
  maxExtractedSizeBytes?: number;
}): Promise<void> => {
  let totalExtractedSize = 0;
  let depassement = false;
  const resolvedTarget = resolve(targetDir) + sep;

  await tar.x({
    file: tarballPath,
    cwd: targetDir,
    filter: (entryPath, entry) => {
      if (depassement) {
        return false;
      }

      const resolvedEntry = resolve(targetDir, entryPath);

      if (!resolvedEntry.startsWith(resolvedTarget)) {
        return false;
      }

      if (
        'type' in entry &&
        (entry.type === 'SymbolicLink' || entry.type === 'Link')
      ) {
        return false;
      }

      totalExtractedSize += entry.size ?? 0;

      if (totalExtractedSize > maxExtractedSizeBytes) {
        depassement = true;

        return false;
      }

      return true;
    },
  });

  if (depassement) {
    throw new ApplicationException(
      `Extracted size exceeds ${maxExtractedSizeBytes} bytes`,
      ApplicationExceptionCode.TARBALL_EXTRACTION_FAILED,
    );
  }
};
