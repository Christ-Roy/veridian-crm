import { randomUUID } from 'crypto';

// Sans dépendance, pour être éprouvé sur un vrai PostgreSQL (scripts/ci/mutations-restauration-structure.sh).
export const STRUCTURE_BIN_TABLE = '_veridianCorbeille';

export type SqlExecutor = {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
};

type RestoreFailure =
  | 'geste_inconnu'
  | 'table_absente'
  | 'liens_en_cercle'
  | 'app_a_reinstaller'
  | 'rien_a_rendre';

export class StructureRestoreError extends Error {
  readonly code: RestoreFailure;

  constructor(code: RestoreFailure, message: string) {
    super(message);
    this.code = code;
  }
}

const quote = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

const rows = async <T>(
  executor: SqlExecutor,
  sql: string,
  parameters: unknown[] = [],
): Promise<T[]> => (await executor.query(sql, parameters)) as T[];

const binOf = (schemaName: string) =>
  `${quote(schemaName)}.${quote(STRUCTURE_BIN_TABLE)}`;

export const openGesture = async (
  executor: SqlExecutor,
  schemaName: string,
): Promise<string> => {
  await executor.query(`CREATE TABLE IF NOT EXISTS ${binOf(schemaName)} (
  "id" bigserial PRIMARY KEY,
  "geste" uuid NOT NULL,
  "supprimeLe" timestamptz NOT NULL DEFAULT now(),
  "genre" text NOT NULL,
  "source" text NOT NULL,
  "identifiant" text NOT NULL,
  "donnee" jsonb NOT NULL
)`);

  return randomUUID();
};

// PostgreSQL itself says what each deletion takes with it: the copy follows the same cascades.
export const keepDefinitions = async (
  executor: SqlExecutor,
  schemaName: string,
  gesture: string,
  deleted: { table: string; ids: string[] }[],
): Promise<void> => {
  const cascades = await rows<{
    child: string;
    parent: string;
    column: string;
  }>(
    executor,
    `SELECT child.relname AS "child", parent.relname AS "parent", attribute.attname AS "column"
       FROM pg_constraint c
       JOIN pg_class child ON child.oid = c.conrelid
       JOIN pg_class parent ON parent.oid = c.confrelid
       JOIN pg_attribute attribute ON attribute.attrelid = c.conrelid AND attribute.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confdeltype = 'c' AND array_length(c.conkey, 1) = 1
        AND c.connamespace = 'core'::regnamespace`,
  );
  const kept = new Map<string, Set<string>>();
  const queue: { table: string; ids: string[] }[] = [];
  const visit = (table: string, ids: string[]) => {
    const known = kept.get(table) ?? new Set<string>();
    const fresh = ids.filter((id) => !known.has(id));

    fresh.forEach((id) => known.add(id));
    kept.set(table, known);

    if (fresh.length > 0) {
      queue.push({ table, ids: fresh });
    }
  };

  deleted.forEach(({ table, ids }) => visit(table, ids));

  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const { table, ids } = next;

    await executor.query(
      `INSERT INTO ${binOf(schemaName)} ("geste", "genre", "source", "identifiant", "donnee")
       SELECT $1, 'definition', $2, t."id"::text, to_jsonb(t) FROM core.${quote(table)} t WHERE t."id" = ANY($3::uuid[])`,
      [gesture, table, ids],
    );

    for (const { child, column } of cascades.filter(
      ({ parent }) => parent === table,
    )) {
      const children = await rows<{ id: string }>(
        executor,
        `SELECT "id" FROM core.${quote(child)} WHERE ${quote(column)} = ANY($1::uuid[])`,
        [ids],
      );

      visit(
        child,
        children.map(({ id }) => id),
      );
    }
  }

  // Uninstalling deletes the application itself right after: its name is what a restore needs to ask for it.
  await executor.query(
    `INSERT INTO ${binOf(schemaName)} ("geste", "genre", "source", "identifiant", "donnee")
     SELECT $1, 'application', 'application', a."id"::text, jsonb_build_object('name', a."name", 'universalIdentifier', a."universalIdentifier")
       FROM core."application" a
      WHERE a."id"::text IN (SELECT b."donnee"->>'applicationId' FROM ${binOf(schemaName)} b WHERE b."geste" = $1 AND b."genre" = $2)`,
    [gesture, 'definition'],
  );
};

// Steps: 1 enums, 2 table, 3 columns, 4 data (not here), 5 defaults, 6 keys, 7 links, 8 indexes.
const SHAPE = `WITH t AS (
  SELECT c.oid, n.oid AS schema_oid, format('%I.%I', n.nspname, c.relname) AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = $1 AND c.relname = $2
), col AS (
  SELECT a.*, pg_get_expr(d.adbin, d.adrelid) AS expression
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = (SELECT oid FROM t) AND a.attnum > 0 AND NOT a.attisdropped
     AND ($3::text[] IS NULL OR a.attname = ANY($3::text[]))
)
SELECT DISTINCT 1 AS "step", 0 AS "rank", e.typname::text AS "name",
       format('CREATE TYPE %I.%I AS ENUM (%s)', $1::text, e.typname,
              (SELECT string_agg(quote_literal(l.enumlabel), ', ' ORDER BY l.enumsortorder) FROM pg_enum l WHERE l.enumtypid = e.oid)) AS "sql"
  FROM col JOIN pg_type e ON col.atttypid IN (e.oid, e.typarray)
 WHERE e.typtype = 'e' AND e.typnamespace = (SELECT schema_oid FROM t)
UNION ALL
SELECT 2, 0, $2::text, format('CREATE TABLE %s ()', t.name) FROM t WHERE $3::text[] IS NULL
UNION ALL
SELECT 3, col.attnum + CASE WHEN col.attgenerated <> '' THEN 10000 ELSE 0 END, col.attname::text,
       format('ALTER TABLE %s ADD COLUMN %I %s%s', t.name, col.attname, format_type(col.atttypid, col.atttypmod),
              CASE WHEN col.attgenerated <> '' THEN format(' GENERATED ALWAYS AS (%s) STORED', col.expression) ELSE '' END)
  FROM col, t
UNION ALL
SELECT 5, 1, col.attname::text, format('ALTER TABLE %s ALTER COLUMN %I SET DEFAULT %s', t.name, col.attname, col.expression)
  FROM col, t WHERE col.attgenerated = '' AND col.expression IS NOT NULL
UNION ALL
SELECT 5, 2, col.attname::text, format('UPDATE %s SET %I = %s WHERE %I IS NULL', t.name, col.attname, col.expression, col.attname)
  FROM col, t WHERE col.attgenerated = '' AND col.expression IS NOT NULL AND col.attnotnull
UNION ALL
SELECT 5, 3, col.attname::text, format('ALTER TABLE %s ALTER COLUMN %I SET NOT NULL', t.name, col.attname)
  FROM col, t WHERE col.attnotnull
UNION ALL
SELECT 7, 0, k.conname::text || ' (orphelins)',
       format('UPDATE %s x SET %I = NULL WHERE x.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM %s p WHERE p.%I = x.%I)',
              k.conrelid::regclass, own.attname, own.attname, k.confrelid::regclass, target.attname, own.attname)
  FROM pg_constraint k
  JOIN pg_attribute own ON own.attrelid = k.conrelid AND own.attnum = k.conkey[1]
  JOIN pg_attribute target ON target.attrelid = k.confrelid AND target.attnum = k.confkey[1]
  JOIN t ON t.oid = k.conrelid
 WHERE k.contype = 'f' AND array_length(k.conkey, 1) = 1 AND NOT own.attnotnull
   AND ($3::text[] IS NULL OR own.attname = ANY($3::text[]))
UNION ALL
SELECT CASE WHEN k.contype = 'f' THEN 7 ELSE 6 END, 1, k.conname::text,
       format('ALTER TABLE %s ADD CONSTRAINT %I %s', t.name, k.conname, pg_get_constraintdef(k.oid))
  FROM pg_constraint k JOIN t ON t.oid = k.conrelid
 WHERE k.contype IN ('p', 'u', 'c', 'f')
   AND ($3::text[] IS NULL OR EXISTS (SELECT 1 FROM col WHERE col.attnum = ANY(k.conkey)))
UNION ALL
SELECT 8, 0, i.relname::text, pg_get_indexdef(x.indexrelid)
  FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN t ON t.oid = x.indrelid
 WHERE NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = x.indexrelid AND k.conrelid = x.indrelid)
   AND ($3::text[] IS NULL OR EXISTS (SELECT 1 FROM col WHERE col.attnum = ANY(x.indkey::int2[])))`;

export const keepRecords = async (
  executor: SqlExecutor,
  schemaName: string,
  gesture: string,
  tableName: string,
  columnNames?: string[],
): Promise<void> => {
  const existing = (
    await rows<{ name: string; stored: boolean }>(
      executor,
      `SELECT column_name AS "name", is_generated = 'NEVER' AS "stored" FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2`,
      [schemaName, tableName],
    )
  ).filter(({ name }) => columnNames?.includes(name) ?? true);

  if (existing.length === 0) {
    return;
  }

  await executor.query(
    `INSERT INTO ${binOf(schemaName)} ("geste", "genre", "source", "identifiant", "donnee")
     SELECT $4, 'forme', $2, s."name", jsonb_build_object('step', s."step", 'rank', s."rank", 'sql', s."sql") FROM (${SHAPE}) s`,
    [
      schemaName,
      tableName,
      columnNames ? existing.map(({ name }) => name) : null,
      gesture,
    ],
  );

  const stored = existing
    .filter((column) => column.stored)
    .map(({ name }) => `t.${quote(name)}`);

  if (stored.length === 0) {
    return;
  }

  await executor.query(
    `INSERT INTO ${binOf(schemaName)} ("geste", "genre", "source", "identifiant", "donnee")
     SELECT $1, $2, $3, t."id"::text, (SELECT to_jsonb(k) FROM (SELECT ${stored.join(', ')}) k)
       FROM ${quote(schemaName)}.${quote(tableName)} t ${
         columnNames
           ? `WHERE ${stored.map((column) => `${column} IS NOT NULL`).join(' OR ')}`
           : ''
       }`,
    [gesture, columnNames ? 'valeur' : 'fiche', tableName],
  );
};

export type KeptGesture = {
  geste: string;
  supprimeLe: string;
  contenu: string[];
  fiches: number;
  fusion: string | null;
  apps: string[];
};

const hasBin = async (executor: SqlExecutor, schemaName: string) =>
  (
    await rows<{ found: boolean }>(
      executor,
      `SELECT to_regclass($1) IS NOT NULL AS "found"`,
      [binOf(schemaName)],
    )
  )[0]?.found === true;

export const listGestures = async (
  executor: SqlExecutor,
  schemaName: string,
): Promise<KeptGesture[]> =>
  (await hasBin(executor, schemaName))
    ? rows<KeptGesture>(
        executor,
        `SELECT "geste", min("supprimeLe") AS "supprimeLe",
                coalesce(array_agg(DISTINCT "source" || ' ' || coalesce("donnee"->>'nameSingular', "donnee"->>'name', "donnee"->>'label', "identifiant"))
                  FILTER (WHERE "genre" = 'definition' AND "source" IN ('objectMetadata', 'fieldMetadata', 'view', 'workflow', 'pageLayout', 'role', 'agent')), '{}') AS "contenu",
                (count(*) FILTER (WHERE "genre" IN ('fiche', 'absorbee')))::int AS "fiches",
                max("source") FILTER (WHERE "genre" = 'absorbee') AS "fusion",
                coalesce(array_agg(DISTINCT "donnee"->>'name') FILTER (WHERE "genre" = 'application'), '{}') AS "apps"
           FROM ${binOf(schemaName)} GROUP BY "geste" ORDER BY 2 DESC LIMIT 200`,
      )
    : [];

// One transaction, opened by the caller: everything comes back, or nothing does.
export const restoreGesture = async (
  executor: SqlExecutor,
  schemaName: string,
  workspaceId: string,
  gesture: string,
): Promise<{ definitions: number; fiches: number; valeurs: number }> => {
  const bin = binOf(schemaName);
  const sources = (await hasBin(executor, schemaName))
    ? await rows<{ genre: string; source: string }>(
        executor,
        `SELECT DISTINCT "genre", "source" FROM ${bin} WHERE "geste" = $1`,
        [gesture],
      )
    : [];

  if (sources.length === 0) {
    throw new StructureRestoreError('geste_inconnu', 'Nothing kept');
  }

  const owners = await missingOwners(executor, bin, workspaceId, gesture);

  if (owners.some(({ reinstalled }) => !reinstalled)) {
    throw new StructureRestoreError(
      'app_a_reinstaller',
      owners.map(({ name }) => name).join(', '),
    );
  }

  if (owners.length > 0) {
    const refilled = await refillReinstalledApp(
      executor,
      schemaName,
      gesture,
      sources,
    );

    await executor.query(`DELETE FROM ${bin} WHERE "geste" = $1`, [gesture]);

    return { definitions: 0, ...refilled };
  }

  const shape = await rows<{ step: number; sql: string }>(
    executor,
    `SELECT DISTINCT ("donnee"->>'step')::int AS "step", ("donnee"->>'rank')::int AS "rank", "identifiant", "donnee"->>'sql' AS "sql"
       FROM ${bin} WHERE "geste" = $1 AND "genre" = 'forme' ORDER BY 1, 2, 3`,
    [gesture],
  );
  const build = async (from: number, to: number) => {
    for (const { step, sql } of shape) {
      if (step >= from && step <= to) {
        await executor.query(sql);
      }
    }
  };
  const sourcesOf = (genre: string) =>
    sources.filter((row) => row.genre === genre).map(({ source }) => source);
  const columnsOf = (genre: string, source: string) =>
    rows<{ name: string }>(
      executor,
      `SELECT DISTINCT jsonb_object_keys("donnee") AS "name" FROM ${bin} WHERE "geste" = $1 AND "genre" = $2 AND "source" = $3`,
      [gesture, genre, source],
    );

  for (const source of [
    ...sourcesOf('valeur'),
    ...sourcesOf('absorbee'),
    ...sourcesOf('lien'),
  ]) {
    const table = `${quote(schemaName)}.${quote(source)}`;
    const [{ found }] = await rows<{ found: boolean }>(
      executor,
      `SELECT to_regclass($1) IS NOT NULL AS "found"`,
      [table],
    );

    if (!found) {
      throw new StructureRestoreError(
        'table_absente',
        `${source} was deleted since: restore it first`,
      );
    }
  }

  await build(1, 3);

  let fiches = 0;
  let valeurs = 0;

  for (const source of sourcesOf('fiche')) {
    const table = `${quote(schemaName)}.${quote(source)}`;
    const names = (await columnsOf('fiche', source)).map(({ name }) =>
      quote(name),
    );
    const [{ count }] = await rows<{ count: number }>(
      executor,
      `WITH put AS (INSERT INTO ${table} (${names.join(', ')})
         SELECT ${names.map((name) => `r.${name}`).join(', ')}
           FROM ${bin} b, jsonb_populate_record(NULL::${table}, b."donnee") r
          WHERE b."geste" = $1 AND b."genre" = 'fiche' AND b."source" = $2 RETURNING 1)
       SELECT count(*)::int AS "count" FROM put`,
      [gesture, source],
    );

    fiches += count;
  }

  for (const source of sourcesOf('valeur')) {
    const table = `${quote(schemaName)}.${quote(source)}`;
    const names = (await columnsOf('valeur', source)).map(({ name }) =>
      quote(name),
    );
    const [{ count }] = await rows<{ count: number }>(
      executor,
      `WITH put AS (UPDATE ${table} t SET ${names.map((name) => `${name} = r.${name}`).join(', ')}
          FROM ${bin} b, jsonb_populate_record(NULL::${table}, b."donnee") r
         WHERE b."geste" = $1 AND b."genre" = 'valeur' AND b."source" = $2 AND t."id"::text = b."identifiant" RETURNING 1)
       SELECT count(*)::int AS "count" FROM put`,
      [gesture, source],
    );

    valeurs += count;
  }

  for (const source of sourcesOf('absorbee')) {
    fiches += await undoMerge(
      executor,
      schemaName,
      gesture,
      source,
      sourcesOf('lien'),
    );
  }

  await build(5, 8);

  const definitions = await restoreDefinitions(
    executor,
    bin,
    workspaceId,
    gesture,
    sourcesOf('definition'),
  );

  if (definitions + fiches + valeurs === 0) {
    throw new StructureRestoreError(
      'rien_a_rendre',
      'Everything this deletion took depends on something deleted since',
    );
  }

  await executor.query(`DELETE FROM ${bin} WHERE "geste" = $1`, [gesture]);

  return { definitions, fiches, valeurs };
};

// The owner of what was deleted: of the objects if any, else of the fields, else of everything.
const missingOwners = (
  executor: SqlExecutor,
  bin: string,
  workspaceId: string,
  gesture: string,
) =>
  rows<{ name: string; reinstalled: boolean }>(
    executor,
    `WITH d AS (
       SELECT b."donnee"->>'applicationId' AS app,
              CASE b."source" WHEN 'objectMetadata' THEN 1 WHEN 'fieldMetadata' THEN 2 ELSE 3 END AS rank
         FROM ${bin} b WHERE b."geste" = $1 AND b."genre" = 'definition' AND b."donnee"->>'applicationId' IS NOT NULL
     )
     SELECT coalesce(k."donnee"->>'name', o.app) AS "name",
            EXISTS (SELECT 1 FROM core."application" n
                     WHERE n."workspaceId" = $2::uuid AND n."universalIdentifier"::text = k."donnee"->>'universalIdentifier') AS "reinstalled"
       FROM (SELECT DISTINCT app FROM d WHERE rank = (SELECT min(rank) FROM d)) o
       LEFT JOIN ${bin} k ON k."geste" = $1 AND k."genre" = 'application' AND k."identifiant" = o.app
      WHERE NOT EXISTS (SELECT 1 FROM core."application" a WHERE a."id"::text = o.app)
      ORDER BY 1`,
    [gesture, workspaceId],
  );

// A reinstalled application has its own definitions, new and complete: only the data comes back. The links are set
// last, when every record is there, and only towards records that still exist.
const refillReinstalledApp = async (
  executor: SqlExecutor,
  schemaName: string,
  gesture: string,
  sources: { genre: string; source: string }[],
): Promise<{ fiches: number; valeurs: number }> => {
  const bin = binOf(schemaName);
  const data = sources.filter(
    ({ genre }) => genre === 'fiche' || genre === 'valeur',
  );
  const plans: {
    genre: string;
    source: string;
    table: string;
    names: string[];
    links: { column: string; parent: string }[];
  }[] = [];

  for (const { genre, source } of data) {
    const current = new Set(await storedColumns(executor, schemaName, source));

    if (current.size === 0) {
      throw new StructureRestoreError(
        'table_absente',
        `${source} does not exist in the reinstalled application`,
      );
    }

    const names = (
      await rows<{ name: string }>(
        executor,
        `SELECT DISTINCT jsonb_object_keys("donnee") AS "name" FROM ${bin} WHERE "geste" = $1 AND "genre" = $2 AND "source" = $3`,
        [gesture, genre, source],
      )
    )
      .map(({ name }) => name)
      .filter((name) => current.has(name));
    const links = await rows<{ column: string; parent: string }>(
      executor,
      `SELECT a.attname AS "column", k.confrelid::regclass::text AS "parent"
         FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
        WHERE k.conrelid = to_regclass($1) AND k.contype = 'f' AND array_length(k.conkey, 1) = 1
          AND NOT a.attnotnull AND a.attname = ANY($2::text[])`,
      [`${quote(schemaName)}.${quote(source)}`, names],
    );

    plans.push({
      genre,
      source,
      table: `${quote(schemaName)}.${quote(source)}`,
      names,
      links,
    });
  }

  const total = { fiches: 0, valeurs: 0 };

  for (const { genre, source, table, names, links } of plans) {
    const linked = new Set(links.map(({ column }) => column));
    const plain = names.filter((name) => !linked.has(name));

    if (plain.length === 0) {
      continue;
    }

    const from = `FROM ${bin} b, jsonb_populate_record(NULL::${table}, b."donnee") r WHERE b."geste" = $1 AND b."genre" = $2 AND b."source" = $3`;
    const [{ count }] = await rows<{ count: number }>(
      executor,
      genre === 'fiche'
        ? `WITH put AS (INSERT INTO ${table} (${plain.map(quote).join(', ')})
             SELECT ${plain.map((name) => `r.${quote(name)}`).join(', ')} ${from} ON CONFLICT DO NOTHING RETURNING 1)
           SELECT count(*)::int AS "count" FROM put`
        : `WITH put AS (UPDATE ${table} t SET ${plain.map((name) => `${quote(name)} = r.${quote(name)}`).join(', ')}
             ${from} AND t."id"::text = b."identifiant" RETURNING 1)
           SELECT count(*)::int AS "count" FROM put`,
      [gesture, genre, source],
    );

    total[genre === 'fiche' ? 'fiches' : 'valeurs'] += count;
  }

  for (const { genre, source, table, links } of plans) {
    for (const { column, parent } of links) {
      const [{ count }] = await rows<{ count: number }>(
        executor,
        `WITH put AS (UPDATE ${table} t SET ${quote(column)} = p."id"
           FROM ${bin} b JOIN ${parent} p ON p."id"::text = b."donnee"->>$4
          WHERE b."geste" = $1 AND b."genre" = $2 AND b."source" = $3 AND t."id"::text = b."identifiant" RETURNING 1)
         SELECT count(*)::int AS "count" FROM put`,
        [gesture, genre, source, column],
      );

      total.valeurs += genre === 'valeur' ? count : 0;
    }
  }

  return total;
};

const storedColumns = async (
  executor: SqlExecutor,
  schemaName: string,
  tableName: string,
): Promise<string[]> =>
  (
    await rows<{ name: string }>(
      executor,
      `SELECT column_name AS "name" FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2 AND is_generated = 'NEVER'`,
      [schemaName, tableName],
    )
  ).map(({ name }) => name);

// A merge deletes the absorbed records for good, rewrites the winner and moves the related records: all three are kept.
export const keepMergeBefore = async (
  executor: SqlExecutor,
  schemaName: string,
  {
    tableName,
    absorbedIds,
    winnerId,
    links,
  }: {
    tableName: string;
    absorbedIds: string[];
    winnerId: string;
    links: { tableName: string; column: string }[];
  },
): Promise<string> => {
  const gesture = await openGesture(executor, schemaName);
  const bin = binOf(schemaName);
  const columns = (await storedColumns(executor, schemaName, tableName)).map(
    (name) => `t.${quote(name)}`,
  );

  await executor.query(
    `INSERT INTO ${bin} ("geste", "genre", "source", "identifiant", "donnee")
     SELECT $1, CASE WHEN t."id" = $4::uuid THEN 'gagnante' ELSE 'absorbee' END, $2, t."id"::text,
            (SELECT to_jsonb(k) FROM (SELECT ${columns.join(', ')}) k)
       FROM ${quote(schemaName)}.${quote(tableName)} t WHERE t."id" = ANY($3::uuid[])`,
    [gesture, tableName, [...absorbedIds, winnerId], winnerId],
  );

  for (const { tableName: related, column } of links) {
    await executor.query(
      `INSERT INTO ${bin} ("geste", "genre", "source", "identifiant", "donnee")
       SELECT $1, 'lien', $2, t."id"::text, jsonb_build_object('colonne', $3::text, 'avant', t.${quote(column)}, 'deletedAt', t."deletedAt")
         FROM ${quote(schemaName)}.${quote(related)} t WHERE t.${quote(column)} = ANY($4::uuid[])`,
      [gesture, related, column, absorbedIds],
    );
  }

  return gesture;
};

export const keepMergeAfter = async (
  executor: SqlExecutor,
  schemaName: string,
  gesture: string,
  tableName: string,
  winnerId: string,
): Promise<void> => {
  const columns = (await storedColumns(executor, schemaName, tableName)).map(
    (name) => `t.${quote(name)}`,
  );

  await executor.query(
    `INSERT INTO ${binOf(schemaName)} ("geste", "genre", "source", "identifiant", "donnee")
     SELECT $1, 'fusionnee', $2, t."id"::text, (SELECT to_jsonb(k) FROM (SELECT ${columns.join(', ')}) k)
       FROM ${quote(schemaName)}.${quote(tableName)} t WHERE t."id" = $3::uuid`,
    [gesture, tableName, winnerId],
  );
};

// What was changed by hand since the merge stays: only what the merge itself wrote is taken back.
const undoMerge = async (
  executor: SqlExecutor,
  schemaName: string,
  gesture: string,
  tableName: string,
  linkedTables: string[],
): Promise<number> => {
  const bin = binOf(schemaName);
  const table = `${quote(schemaName)}.${quote(tableName)}`;
  const current = new Set(await storedColumns(executor, schemaName, tableName));
  const rewritten = (
    await rows<{ name: string }>(
      executor,
      `SELECT k.key AS "name"
         FROM ${bin} b JOIN ${bin} a ON a."geste" = b."geste" AND a."genre" = 'fusionnee' AND a."identifiant" = b."identifiant"
         JOIN ${table} t ON t."id"::text = b."identifiant", jsonb_each(b."donnee") k
        WHERE b."geste" = $1 AND b."genre" = 'gagnante' AND k.key NOT IN ('id', 'updatedAt')
          AND k.value IS DISTINCT FROM a."donnee"->k.key AND to_jsonb(t)->k.key IS NOT DISTINCT FROM a."donnee"->k.key`,
      [gesture],
    )
  ).filter(({ name }) => current.has(name));

  if (rewritten.length > 0) {
    await executor.query(
      `UPDATE ${table} t SET ${rewritten.map(({ name }) => `${quote(name)} = r.${quote(name)}`).join(', ')}
         FROM ${bin} b, jsonb_populate_record(NULL::${table}, b."donnee") r
        WHERE b."geste" = $1 AND b."genre" = 'gagnante' AND t."id"::text = b."identifiant"`,
      [gesture],
    );
  }

  const names = (
    await rows<{ name: string }>(
      executor,
      `SELECT DISTINCT jsonb_object_keys("donnee") AS "name" FROM ${bin} WHERE "geste" = $1 AND "genre" = 'absorbee'`,
      [gesture],
    )
  )
    .filter(({ name }) => current.has(name))
    .map(({ name }) => quote(name));
  const [{ count }] = await rows<{ count: number }>(
    executor,
    `WITH put AS (INSERT INTO ${table} (${names.join(', ')})
       SELECT ${names.map((name) => `r.${name}`).join(', ')}
         FROM ${bin} b, jsonb_populate_record(NULL::${table}, b."donnee") r
        WHERE b."geste" = $1 AND b."genre" = 'absorbee' RETURNING 1)
     SELECT count(*)::int AS "count" FROM put`,
    [gesture],
  );

  for (const related of linkedTables) {
    const columns = new Set(await storedColumns(executor, schemaName, related));
    const moved = await rows<{ name: string }>(
      executor,
      `SELECT DISTINCT "donnee"->>'colonne' AS "name" FROM ${bin} WHERE "geste" = $1 AND "genre" = 'lien' AND "source" = $2`,
      [gesture, related],
    );

    for (const { name } of moved.filter((column) => columns.has(column.name))) {
      await executor.query(
        `UPDATE ${quote(schemaName)}.${quote(related)} t
            SET ${quote(name)} = (b."donnee"->>'avant')::uuid,
                "deletedAt" = CASE WHEN b."donnee"->>'deletedAt' IS NULL AND t."deletedAt" = m."supprimeLe" THEN NULL ELSE t."deletedAt" END
           FROM ${bin} b, ${bin} m
          WHERE b."geste" = $1 AND b."genre" = 'lien' AND b."source" = $2 AND b."donnee"->>'colonne' = $3
            AND m."geste" = $1 AND m."genre" = 'gagnante' AND t."id"::text = b."identifiant"
            AND (t.${quote(name)} IS NULL OR t.${quote(name)}::text IN (m."identifiant", b."donnee"->>'avant'))`,
        [gesture, related, name],
      );
    }
  }

  return count;
};

type Link = { child: string; parent: string; column: string; rule: string };

const restoreDefinitions = async (
  executor: SqlExecutor,
  bin: string,
  workspaceId: string,
  gesture: string,
  tables: string[],
): Promise<number> => {
  const links = await rows<Link>(
    executor,
    `SELECT child.relname AS "child", parent.relname AS "parent", attribute.attname AS "column", c.confdeltype::text AS "rule"
       FROM pg_constraint c
       JOIN pg_class child ON child.oid = c.conrelid
       JOIN pg_class parent ON parent.oid = c.confrelid
       JOIN pg_attribute attribute ON attribute.attrelid = c.conrelid AND attribute.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace = 'core'::regnamespace
        AND child.relname = ANY($1::text[])`,
    [tables],
  );
  const ordered: string[] = [];
  const open = new Set<string>();
  const place = (table: string) => {
    if (ordered.includes(table)) {
      return;
    }

    if (open.has(table)) {
      throw new StructureRestoreError('liens_en_cercle', table);
    }

    open.add(table);
    links
      .filter(
        ({ child, parent, rule }) =>
          child === table &&
          parent !== table &&
          rule !== 'n' &&
          tables.includes(parent),
      )
      .forEach(({ parent }) => place(parent));
    ordered.push(table);
  };

  tables.forEach(place);

  let count = 0;

  for (const table of ordered) {
    const own = links.filter(
      ({ child, parent }) => child === table && parent !== table,
    );
    const late = new Set(
      own.filter(({ rule }) => rule === 'n').map(({ column }) => column),
    );
    const names = (
      await rows<{ name: string }>(
        executor,
        `SELECT column_name AS "name" FROM information_schema.columns
          WHERE table_schema = 'core' AND table_name = $1 AND is_generated = 'NEVER'`,
        [table],
      )
    ).map(({ name }) => name);
    // A parent deleted since would have taken this row with it: it stays out.
    const conditions = own
      .filter(({ column }) => !late.has(column))
      .map(
        ({ parent, column }) =>
          `(r.${quote(column)} IS NULL OR EXISTS (SELECT 1 FROM core.${quote(parent)} p WHERE p."id" = r.${quote(column)}))`,
      );
    const [put] = await rows<{ count: number }>(
      executor,
      `WITH put AS (INSERT INTO core.${quote(table)} (${names.map(quote).join(', ')})
         SELECT ${names.map((name) => (late.has(name) ? 'NULL' : `r.${quote(name)}`)).join(', ')}
           FROM ${bin} b, jsonb_populate_record(NULL::core.${quote(table)}, b."donnee") r
          WHERE b."geste" = $1 AND b."genre" = 'definition' AND b."source" = $2
            AND b."donnee"->>'workspaceId' = $3
            ${conditions.map((condition) => `AND ${condition}`).join(' ')} RETURNING 1)
       SELECT count(*)::int AS "count" FROM put`,
      [gesture, table, workspaceId],
    );

    count += put.count;
  }

  for (const { child, parent, column } of links.filter(
    ({ rule, child: from, parent: to }) => rule === 'n' && from !== to,
  )) {
    await executor.query(
      `UPDATE core.${quote(child)} x SET ${quote(column)} = p."id"
         FROM ${bin} b JOIN core.${quote(parent)} p ON p."id"::text = b."donnee"->>'${column.replace(/'/g, "''")}'
        WHERE b."geste" = $1 AND b."genre" = 'definition' AND b."source" = $2 AND x."id"::text = b."identifiant"`,
      [gesture, child],
    );
  }

  return count;
};
