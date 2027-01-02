// Un espace ne se supprime pas pendant qu'on écrit sa structure (02/01/2027 : suppression en 500, interblocage 40P01 avec
// l'installation des apps de base). Chaque migration tient ce verrou en partagé, la suppression le prend en exclusif.
// PostgreSQL refuse l'essai partagé dès qu'une demande exclusive attend : aucune migration ne passe devant la suppression.
type SqlExecutor = {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
};

export const getWorkspaceMetadataLockName = (workspaceId: string) =>
  `workspace-metadata-${workspaceId}`;

const readFlag = async (
  executor: SqlExecutor,
  sql: string,
  parameter: string,
): Promise<boolean> => {
  const [row] = (await executor.query(sql, [parameter])) as {
    flag?: boolean;
  }[];

  return row?.flag === true;
};

const doesWorkspaceExist = (executor: SqlExecutor, workspaceId: string) =>
  readFlag(
    executor,
    'SELECT EXISTS (SELECT 1 FROM core.workspace WHERE id = $1) AS "flag"',
    workspaceId,
  );

// The existence check is a second statement: its snapshot must be taken after the lock is obtained.
export const tryShareWorkspaceMetadataLockInTransaction = async (
  executor: SqlExecutor,
  workspaceId: string,
): Promise<boolean> =>
  (await readFlag(
    executor,
    'SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1, 0)) AS "flag"',
    getWorkspaceMetadataLockName(workspaceId),
  )) && (await doesWorkspaceExist(executor, workspaceId));

// The executor must be bound to a single connection: the lock belongs to the session.
export const withSharedWorkspaceMetadataLock = async (
  executor: SqlExecutor,
  workspaceId: string,
  callback: () => Promise<boolean>,
): Promise<boolean | 'workspace-being-deleted'> => {
  const lockName = getWorkspaceMetadataLockName(workspaceId);

  if (
    !(await readFlag(
      executor,
      'SELECT pg_try_advisory_lock_shared(hashtextextended($1, 0)) AS "flag"',
      lockName,
    ))
  ) {
    return 'workspace-being-deleted';
  }

  try {
    return (await doesWorkspaceExist(executor, workspaceId))
      ? await callback()
      : 'workspace-being-deleted';
  } finally {
    await executor.query(
      'SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))',
      [lockName],
    );
  }
};

export const isWorkspaceDeletionWaiting = (
  executor: SqlExecutor,
  workspaceId: string,
): Promise<boolean> =>
  readFlag(
    executor,
    `SELECT EXISTS (
       SELECT 1
         FROM pg_locks l, (SELECT hashtextextended($1, 0) AS key) k
        WHERE l.locktype = 'advisory'
          AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
          AND l.objsubid = 1
          AND l.classid = ((k.key >> 32) & 4294967295)::oid
          AND l.objid = (k.key & 4294967295)::oid
          AND l.mode = 'ExclusiveLock'
          AND NOT l.granted
     ) AS "flag"`,
    getWorkspaceMetadataLockName(workspaceId),
  );
