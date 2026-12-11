import { mkdtemp, mkdir, readFile, rm, symlink, writeFile, access, link } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import * as tar from 'tar';

import { ApplicationException } from 'src/engine/core-modules/application/application.exception';

import { extractTarballSecurely } from 'src/engine/core-modules/application/application-package/utils/extract-tarball-securely.util';

// Veridian (11/12/2026, GHSA tar < 8.0.0 : liens symboliques qui sortent du dossier, chaînes de liens) :
// notre filtre refuse tout lien et tout chemin hors de la cible. Ce spec le prouve par une archive hostile ;
// sabotage : retirer la garde des liens ou celle des chemins fait tomber le spec.
describe('extractTarballSecurely', () => {
  let workDir: string;

  beforeEach(async () => {
    workDir = await mkdtemp(join(tmpdir(), 'extract-tarball-'));
  });

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  const exists = (path: string) =>
    access(path).then(
      () => true,
      () => false,
    );

  it('extrait un fichier ordinaire de la cible', async () => {
    const src = join(workDir, 'src', 'package');
    await mkdir(src, { recursive: true });
    await writeFile(join(src, 'index.js'), 'module.exports = 1;');
    const archive = join(workDir, 'ok.tgz');
    await tar.create({ gzip: true, file: archive, cwd: join(workDir, 'src') }, ['package']);

    const target = join(workDir, 'target');
    await mkdir(target);
    await extractTarballSecurely({ tarballPath: archive, targetDir: target });

    expect(await readFile(join(target, 'package', 'index.js'), 'utf8')).toBe(
      'module.exports = 1;',
    );
  });

  it('refuse un lien symbolique qui pointe hors de la cible', async () => {
    const src = join(workDir, 'src', 'package');
    await mkdir(src, { recursive: true });
    await writeFile(join(src, 'index.js'), 'ok');
    const outside = join(workDir, 'outside');
    await mkdir(outside);
    await symlink(outside, join(src, 'escape'));
    await symlink('index.js', join(src, 'alias.js')); // lien relatif, DANS la cible : tar le laisserait passer
    const archive = join(workDir, 'link.tgz');
    await tar.create({ gzip: true, file: archive, cwd: join(workDir, 'src') }, ['package']);

    const target = join(workDir, 'target');
    await mkdir(target);
    await extractTarballSecurely({ tarballPath: archive, targetDir: target });

    expect(await exists(join(target, 'package', 'escape'))).toBe(false);
    expect(await exists(join(target, 'package', 'alias.js'))).toBe(false);
    expect(await exists(join(target, 'package', 'index.js'))).toBe(true);
  });

  it('refuse un chemin qui sort de la cible (../)', async () => {
    const src = join(workDir, 'src');
    await mkdir(src, { recursive: true });
    await writeFile(join(workDir, 'escape.txt'), 'hostile');
    const archive = join(workDir, 'traversal.tgz');
    await tar.create(
      { gzip: true, file: archive, cwd: src, preservePaths: true },
      ['../escape.txt'],
    );
    // La source part : si l'extraction la recrée hors cible, c'est la fuite.
    await rm(join(workDir, 'escape.txt'));

    const target = join(workDir, 'target');
    await mkdir(target);
    await extractTarballSecurely({ tarballPath: archive, targetDir: target });

    expect(await exists(join(workDir, 'escape.txt'))).toBe(false);
    expect(await exists(join(target, 'escape.txt'))).toBe(false);
  });

  it('refuse un lien physique (hard link) vers un fichier de l\'archive', async () => {
    const src = join(workDir, 'src', 'package');
    await mkdir(src, { recursive: true });
    await writeFile(join(src, 'a.txt'), 'ok');
    await link(join(src, 'a.txt'), join(src, 'b.txt'));
    const archive = join(workDir, 'hardlink.tgz');
    await tar.create({ gzip: true, file: archive, cwd: join(workDir, 'src') }, ['package']);

    const target = join(workDir, 'target');
    await mkdir(target);
    await extractTarballSecurely({ tarballPath: archive, targetDir: target });

    expect(await exists(join(target, 'package', 'a.txt'))).toBe(true);
    expect(await exists(join(target, 'package', 'b.txt'))).toBe(false);
  });

  it('refuse une archive qui dépasse la taille maximale', async () => {
    const src = join(workDir, 'src', 'package');
    await mkdir(src, { recursive: true });
    await writeFile(join(src, 'big.bin'), Buffer.alloc(4096, 1));
    const archive = join(workDir, 'big.tgz');
    await tar.create({ gzip: true, file: archive, cwd: join(workDir, 'src') }, ['package']);

    const target = join(workDir, 'target');
    await mkdir(target);

    await expect(
      extractTarballSecurely({
        tarballPath: archive,
        targetDir: target,
        maxExtractedSizeBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(ApplicationException);
  });

  it('refuse un chemin absolu hors de la cible', async () => {
    const outside = join(workDir, 'absolu.txt');
    await writeFile(outside, 'hostile');
    const archive = join(workDir, 'absolu.tgz');
    await tar.create({ gzip: true, file: archive, cwd: workDir, preservePaths: true }, [outside]);
    await rm(outside);

    const target = join(workDir, 'target');
    await mkdir(target);
    await extractTarballSecurely({ tarballPath: archive, targetDir: target });

    expect(await exists(outside)).toBe(false);
  });
});
