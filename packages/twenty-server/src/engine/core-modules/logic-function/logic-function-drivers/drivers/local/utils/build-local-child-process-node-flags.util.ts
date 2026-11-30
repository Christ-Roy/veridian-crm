export const buildLocalChildProcessNodeFlags = ({
  readableDirectories,
  writableDirectory,
  shouldAllowNetwork,
}: {
  readableDirectories: string[];
  writableDirectory: string;
  shouldAllowNetwork: boolean;
}): string[] => [
  '--permission',
  // Veridian (30/11/2026) : pas de --allow-addons. Un module natif sort du modèle de permissions et lirait
  // l'environnement du serveur (bases, secrets) ; aucune de nos apps n'en embarque.
  '--disable-warning=SecurityWarning',
  ...(shouldAllowNetwork
    ? ['--allow-net', '--disable-warning=ExperimentalWarning']
    : []),
  ...readableDirectories.map(
    (readableDirectory) => `--allow-fs-read=${readableDirectory}`,
  ),
  `--allow-fs-write=${writableDirectory}`,
];
