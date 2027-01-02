// Éprouve structure-bin-sql.util.ts sur un vrai PostgreSQL embarqué (PGlite) : tout ce qu'une suppression emporte revient
// identique. Usage : node --experimental-strip-types epreuve-restauration-structure.mjs <dossier où PGlite est installé>
// Codes : 0 vrai, 1 faux, 2 non abouti.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const requerir = createRequire(resolve(process.argv[2] ?? '.', 'x.js'));
const { PGlite } = await import(
  pathToFileURL(requerir.resolve('@electric-sql/pglite')).href
).catch((e) => {
  console.log(`NON ABOUTI : PGlite introuvable (${e.message})`);
  process.exit(2);
});
const { keepDefinitions, keepMergeAfter, keepMergeBefore, keepRecords, listGestures, openGesture, restoreGesture } =
  await import('../../packages/twenty-server/src/engine/core-modules/veridian-corbeille/utils/structure-bin-sql.util.ts');

const S = 'workspace_essai';
const ESPACE = '00000000-0000-4000-8000-000000000001';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pg = new PGlite();
const executor = { query: async (sql, p = []) => (await pg.query(sql, p)).rows };
let rate = 0;
const constat = (nom, vrai, lu = '') => {
  if (!vrai) rate = 1;
  console.log(`${vrai ? 'OK    ' : 'ECHEC '}${nom} ${vrai ? '' : lu}`);
};

await pg.exec(`
CREATE SCHEMA core;
CREATE TABLE core.workspace (id uuid PRIMARY KEY);
CREATE TABLE core.member (id uuid PRIMARY KEY);
CREATE TABLE core.application (id uuid PRIMARY KEY, "workspaceId" uuid, "universalIdentifier" uuid, name text);
CREATE TABLE core."frontComponent" (id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, "applicationId" uuid REFERENCES core.application ON DELETE CASCADE);
CREATE TABLE core.role (id uuid PRIMARY KEY, "workspaceId" uuid REFERENCES core.workspace ON DELETE CASCADE);
CREATE TABLE core."objectMetadata" (id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL REFERENCES core.workspace ON DELETE CASCADE, "nameSingular" text);
CREATE TABLE core."fieldMetadata" (id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL REFERENCES core.workspace ON DELETE CASCADE, name text, options jsonb,
  "objectMetadataId" uuid NOT NULL REFERENCES core."objectMetadata" ON DELETE CASCADE,
  "relationTargetFieldMetadataId" uuid REFERENCES core."fieldMetadata");
CREATE TABLE core."fieldPermission" (id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, "roleId" uuid NOT NULL REFERENCES core.role ON DELETE CASCADE,
  "fieldMetadataId" uuid NOT NULL REFERENCES core."fieldMetadata" ON DELETE CASCADE);
CREATE TABLE core.view (id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, name text, "objectMetadataId" uuid REFERENCES core."objectMetadata" ON DELETE CASCADE,
  "createdBy" uuid REFERENCES core.member ON DELETE SET NULL);
CREATE TABLE core."pageLayout" (id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, "objectMetadataId" uuid REFERENCES core."objectMetadata" ON DELETE CASCADE, "defaultTabId" uuid);
CREATE TABLE core."pageLayoutTab" (id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, "pageLayoutId" uuid NOT NULL REFERENCES core."pageLayout" ON DELETE CASCADE);
ALTER TABLE core."pageLayout" ADD CONSTRAINT boucle FOREIGN KEY ("defaultTabId") REFERENCES core."pageLayoutTab" ON DELETE SET NULL;
CREATE SCHEMA ${S};
CREATE TYPE ${S}."_chantier_etat_enum" AS ENUM ('NEUF', 'L''été', 'FINI');
CREATE TABLE ${S}.company (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, "chantierId" uuid);
CREATE TABLE ${S}."_chantier" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, etat ${S}."_chantier_etat_enum" NOT NULL DEFAULT 'NEUF',
  etats ${S}."_chantier_etat_enum"[], "montantAmountMicros" numeric, notes jsonb, "creeLe" timestamptz NOT NULL DEFAULT now(), "companyId" uuid,
  "searchVector" tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(name, ''))) STORED,
  CONSTRAINT "FK_societe" FOREIGN KEY ("companyId") REFERENCES ${S}.company(id) ON DELETE SET NULL);
ALTER TABLE ${S}.company ADD CONSTRAINT "FK_chantier" FOREIGN KEY ("chantierId") REFERENCES ${S}."_chantier"(id) ON DELETE SET NULL;
CREATE INDEX "IDX_societe" ON ${S}."_chantier" ("companyId");
CREATE UNIQUE INDEX "IDX_nom" ON ${S}."_chantier" (name) WHERE name IS NOT NULL;
CREATE INDEX "IDX_recherche" ON ${S}."_chantier" USING gin ("searchVector");
INSERT INTO core.workspace VALUES ('${ESPACE}');
INSERT INTO core.member VALUES ('${id(5)}'), ('${id(6)}');
INSERT INTO core.role VALUES ('${id(7)}', '${ESPACE}'), ('${id(8)}', '${ESPACE}');
INSERT INTO core."objectMetadata" VALUES ('${id(10)}', '${ESPACE}', 'chantier'), ('${id(11)}', '${ESPACE}', 'company');
INSERT INTO core."fieldMetadata" VALUES ('${id(20)}', '${ESPACE}', 'etat', '[{"value":"NEUF"}]', '${id(10)}', NULL),
  ('${id(21)}', '${ESPACE}', 'company', NULL, '${id(10)}', '${id(22)}'), ('${id(22)}', '${ESPACE}', 'chantiers', NULL, '${id(11)}', '${id(21)}');
INSERT INTO core."fieldPermission" VALUES ('${id(30)}', '${ESPACE}', '${id(7)}', '${id(20)}'), ('${id(31)}', '${ESPACE}', '${id(8)}', '${id(20)}');
INSERT INTO core.view VALUES ('${id(40)}', '${ESPACE}', 'Tous', '${id(10)}', '${id(5)}'), ('${id(41)}', '${ESPACE}', 'Les miens', '${id(10)}', '${id(6)}');
INSERT INTO core."pageLayout" VALUES ('${id(50)}', '${ESPACE}', '${id(10)}', NULL);
INSERT INTO core."pageLayoutTab" VALUES ('${id(51)}', '${ESPACE}', '${id(50)}');
UPDATE core."pageLayout" SET "defaultTabId" = '${id(51)}';
INSERT INTO ${S}.company VALUES ('${id(60)}', 'Alpha', NULL), ('${id(61)}', 'Beta', NULL);
INSERT INTO ${S}."_chantier" (id, name, etat, etats, "montantAmountMicros", notes, "companyId") VALUES
  ('${id(70)}', 'Toit', 'FINI', '{NEUF,"L''été"}', 12345678901234567890, '{"a":[1,"é"]}', '${id(60)}'), ('${id(71)}', NULL, 'L''été', NULL, NULL, NULL, '${id(61)}');
UPDATE ${S}.company SET "chantierId" = '${id(70)}' WHERE id = '${id(60)}';
`);

const TABLES = ['objectMetadata', 'fieldMetadata', 'fieldPermission', 'view', 'pageLayout', 'pageLayoutTab'];
const photo = async () => {
  const lire = async (sql) => JSON.stringify(await executor.query(sql));
  const forme = (t) => `SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull, a.attgenerated, pg_get_expr(d.adbin, d.adrelid) AS defaut
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = to_regclass('${S}."${t}"') AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1`;
  const sortie = {};
  for (const t of TABLES) sortie[t] = await lire(`SELECT to_jsonb(x) AS l FROM core."${t}" x ORDER BY id`);
  for (const t of ['_chantier', 'company']) {
    sortie[`forme ${t}`] = await lire(forme(t));
    sortie[`contraintes ${t}`] = await lire(`SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = to_regclass('${S}."${t}"') AND contype <> 'n' ORDER BY 1`);
    sortie[`index ${t}`] = await lire(`SELECT indexdef FROM pg_indexes WHERE schemaname = '${S}' AND tablename = '${t}' ORDER BY 1`);
  }
  sortie['énumérations'] = await lire(`SELECT t.typname, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS v FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid GROUP BY 1 ORDER BY 1`);
  return sortie;
};
const fiches = async (t) => JSON.stringify((await pg.query(`SELECT to_jsonb(x) AS l FROM ${S}."${t}" x ORDER BY id`)).rows);
const compare = (nom, avant, apres) => {
  for (const k of Object.keys(avant)) constat(`${nom} : ${k} identique`, avant[k] === apres[k], `\n  avant ${avant[k]}\n  après ${apres[k]}`);
};
const rendre = async (geste) => {
  await pg.exec('BEGIN');
  try {
    const rendu = await restoreGesture(executor, S, ESPACE, geste);
    await pg.exec('COMMIT');
    return rendu;
  } catch (e) {
    await pg.exec('ROLLBACK');
    return { erreur: e.code ?? 'inconnue', message: e.message };
  }
};

try {
  const avant = { ...(await photo()), fiches: await fiches('_chantier'), 'fiches company': await fiches('company') };

  let geste = await openGesture(executor, S);
  await keepDefinitions(executor, S, geste, [{ table: 'objectMetadata', ids: [id(10)] }, { table: 'fieldMetadata', ids: [id(22)] }]);
  await keepRecords(executor, S, geste, '_chantier');
  await keepRecords(executor, S, geste, 'company', ['chantierId']);
  await pg.exec(`UPDATE core."fieldMetadata" SET "relationTargetFieldMetadataId" = NULL; DELETE FROM core."objectMetadata" WHERE id = '${id(10)}';
    DELETE FROM core."fieldMetadata" WHERE id = '${id(22)}'; ALTER TABLE ${S}.company DROP COLUMN "chantierId"; DROP TABLE ${S}."_chantier"; DROP TYPE ${S}."_chantier_etat_enum"`);
  constat('témoin : objet vraiment parti', (await photo())['forme _chantier'] === '[]');
  const liste = await listGestures(executor, S);
  constat('liste : le geste, son objet, ses 2 fiches', liste.length === 1 && liste[0].fiches === 2 && liste[0].contenu.includes('objectMetadata chantier'), JSON.stringify(liste));
  let rendu = await rendre(geste);
  constat('objet rendu : 2 fiches, et le lien de la société', rendu.fiches === 2 && rendu.valeurs === 1, JSON.stringify(rendu));
  compare('objet', avant, { ...(await photo()), fiches: await fiches('_chantier'), 'fiches company': await fiches('company') });
  constat('geste rendu : plus dans la liste', (await listGestures(executor, S)).length === 0);
  constat('geste inconnu : refusé', (await rendre(geste)).erreur === 'geste_inconnu');

  geste = await openGesture(executor, S);
  await keepDefinitions(executor, S, geste, [{ table: 'fieldMetadata', ids: [id(20)] }]);
  await keepRecords(executor, S, geste, '_chantier', ['etat', 'etats']);
  await pg.exec(`DELETE FROM core."fieldMetadata" WHERE id = '${id(20)}'; ALTER TABLE ${S}."_chantier" DROP COLUMN etat, DROP COLUMN etats; DROP TYPE ${S}."_chantier_etat_enum";
    INSERT INTO ${S}."_chantier" (id, name) VALUES ('${id(72)}', 'Né entre-temps'); DELETE FROM core.role WHERE id = '${id(8)}'`);
  rendu = await rendre(geste);
  constat('champ rendu : 2 valeurs', rendu.valeurs === 2, JSON.stringify(rendu));
  const lus = (await pg.query(`SELECT etat::text, etats::text FROM ${S}."_chantier" ORDER BY id`)).rows;
  constat('champ : valeurs exactes, défaut pour la fiche née entre-temps', JSON.stringify(lus) === JSON.stringify([{ etat: 'FINI', etats: `{NEUF,"L'été"}` }, { etat: "L'été", etats: null }, { etat: 'NEUF', etats: null }])
    || JSON.stringify(lus) === JSON.stringify([{ etat: 'FINI', etats: "{NEUF,L'été}" }, { etat: "L'été", etats: null }, { etat: 'NEUF', etats: null }]), JSON.stringify(lus));
  const droits = (await pg.query(`SELECT id FROM core."fieldPermission"`)).rows.map((l) => l.id);
  constat('champ : le droit d’un rôle supprimé depuis ne revient pas', JSON.stringify(droits) === JSON.stringify([id(30)]), droits);
  compare('champ', { 'forme _chantier': avant['forme _chantier'], 'contraintes _chantier': avant['contraintes _chantier'], 'index _chantier': avant['index _chantier'] }, await photo());

  geste = await openGesture(executor, S);
  await keepDefinitions(executor, S, geste, [{ table: 'fieldMetadata', ids: [id(21)] }]);
  await keepRecords(executor, S, geste, '_chantier', ['companyId']);
  await pg.exec(`UPDATE core."fieldMetadata" SET "relationTargetFieldMetadataId" = NULL; DELETE FROM core."fieldMetadata" WHERE id = '${id(21)}';
    ALTER TABLE ${S}."_chantier" DROP COLUMN "companyId"; DELETE FROM ${S}.company WHERE id = '${id(61)}'`);
  rendu = await rendre(geste);
  const liens = (await pg.query(`SELECT "companyId" AS c FROM ${S}."_chantier" ORDER BY id`)).rows.map((l) => l.c);
  constat('relation : lien rendu, lien vers une fiche disparue vidé', JSON.stringify(liens) === JSON.stringify([id(60), null, null]), JSON.stringify([rendu, liens]));
  constat('relation : clé étrangère et index revenus', (await photo())['contraintes _chantier'] === avant['contraintes _chantier'] && (await photo())['index _chantier'] === avant['index _chantier']);

  geste = await openGesture(executor, S);
  await keepDefinitions(executor, S, geste, [{ table: 'view', ids: [id(40), id(41)] }]);
  await pg.exec(`DELETE FROM core.view; DELETE FROM core.member WHERE id = '${id(6)}'`);
  await rendre(geste);
  const vues = (await pg.query(`SELECT name, "createdBy" FROM core.view ORDER BY id`)).rows;
  constat('vue : rendue, auteur gardé, auteur disparu vidé', JSON.stringify(vues) === JSON.stringify([{ name: 'Tous', createdBy: id(5) }, { name: 'Les miens', createdBy: null }]), JSON.stringify(vues));

  await pg.exec(`CREATE TABLE ${S}.person (id uuid PRIMARY KEY, name text, email text UNIQUE, ville text, "updatedAt" timestamptz NOT NULL DEFAULT now(), recherche tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(name, ''))) STORED);
    CREATE TABLE ${S}.note (id uuid PRIMARY KEY, texte text, "deletedAt" timestamptz, "personId" uuid REFERENCES ${S}.person(id) ON DELETE SET NULL);
    INSERT INTO ${S}.person (id, name, email, ville) VALUES ('${id(80)}', 'Ana', NULL, 'Lyon'), ('${id(81)}', 'Anna', 'a@x', NULL), ('${id(82)}', 'Témoin', 't@x', NULL);
    INSERT INTO ${S}.note VALUES ('${id(90)}', 'suit', NULL, '${id(81)}'), ('${id(91)}', 'doublon', NULL, '${id(81)}'), ('${id(92)}', 'déjà jetée', '2026-01-01', '${id(81)}'),
      ('${id(93)}', 'de la gagnante', NULL, '${id(80)}'), ('${id(94)}', 'redonnée ensuite', NULL, '${id(81)}')`);
  const personnes = async () => (await pg.query(`SELECT to_jsonb(p) - 'updatedAt' AS l FROM ${S}.person p ORDER BY id`)).rows.map(({ l }) => l);
  const notes = async () => (await pg.query(`SELECT to_jsonb(n) AS l FROM ${S}.note n ORDER BY id`)).rows.map(({ l }) => l);
  const [gensAvant, notesAvant] = [await personnes(), await notes()];
  const fusionner = async (corps) => {
    await pg.exec('BEGIN');
    const g = await keepMergeBefore(executor, S, { tableName: 'person', absorbedIds: [id(81)], winnerId: id(80), links: [{ tableName: 'note', column: 'personId' }] });
    await pg.exec(`UPDATE ${S}.note SET "deletedAt" = now() WHERE id = '${id(91)}'; UPDATE ${S}.note SET "personId" = '${id(80)}' WHERE "personId" = '${id(81)}' AND id <> '${id(91)}';
      DELETE FROM ${S}.person WHERE id = '${id(81)}'; UPDATE ${S}.person SET name = 'Anna', email = 'a@x' WHERE id = '${id(80)}'`);
    await keepMergeAfter(executor, S, g, 'person', id(80));
    await pg.exec('COMMIT');
    if (corps) await pg.exec(corps);
    return g;
  };
  geste = await fusionner();
  constat('fusion : témoin, la fiche absorbée est partie', (await personnes()).length === 2);
  constat('fusion : annoncée dans la liste', (await listGestures(executor, S))[0].fusion === 'person');
  rendu = await rendre(geste);
  constat('fusion défaite : fiches identiques', JSON.stringify(await personnes()) === JSON.stringify(gensAvant), JSON.stringify([rendu, await personnes()]));
  constat('fusion défaite : notes identiques, le doublon ressorti de la corbeille', JSON.stringify(await notes()) === JSON.stringify(notesAvant), JSON.stringify(await notes()));
  geste = await fusionner(`UPDATE ${S}.person SET ville = 'Paris', name = 'Anna B.' WHERE id = '${id(80)}'; UPDATE ${S}.note SET "personId" = '${id(82)}' WHERE id = '${id(94)}'`);
  rendu = await rendre(geste);
  const gens = await personnes();
  constat('fusion défaite plus tard : les retouches faites depuis restent', gens[0].ville === 'Paris' && gens[0].name === 'Anna B.' && gens[0].email === null && gens[1].email === 'a@x', JSON.stringify([rendu, gens]));
  constat('fusion défaite plus tard : une note redonnée à un autre reste à lui', (await notes()).find((n) => n.id === id(94)).personId === id(82));

  const U = id(300);
  const installer = (n) => pg.exec(`INSERT INTO core.application VALUES ('${id(n)}', '${ESPACE}', '${U}', 'Téléphonie');
    INSERT INTO core."objectMetadata" ("id", "workspaceId", "nameSingular", "applicationId") VALUES ('${id(n + 1)}', '${ESPACE}', 'appel', '${id(n)}'), ('${id(n + 2)}', '${ESPACE}', 'ligne', '${id(n)}');
    CREATE TABLE ${S}._ligne (id uuid PRIMARY KEY, nom text, recherche tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(nom, ''))) STORED);
    CREATE TABLE ${S}._appel (id uuid PRIMARY KEY, duree int NOT NULL DEFAULT 0, "ligneId" uuid REFERENCES ${S}._ligne(id) ON DELETE SET NULL, "personId" uuid REFERENCES ${S}.person(id) ON DELETE SET NULL);
    ALTER TABLE ${S}.person ADD COLUMN "ligneId" uuid REFERENCES ${S}._ligne(id) ON DELETE SET NULL`);
  await pg.exec(`ALTER TABLE core."objectMetadata" ADD COLUMN "applicationId" uuid REFERENCES core.application ON DELETE CASCADE`);
  await installer(301);
  await pg.exec(`INSERT INTO ${S}._ligne VALUES ('${id(320)}', 'pro'); INSERT INTO ${S}._appel VALUES ('${id(321)}', 42, '${id(320)}', '${id(80)}'), ('${id(322)}', 7, '${id(320)}', '${id(82)}');
    UPDATE ${S}.person SET "ligneId" = '${id(320)}' WHERE id = '${id(80)}'`);
  const appels = async () => JSON.stringify([(await pg.query(`SELECT * FROM ${S}._appel ORDER BY id`)).rows, (await pg.query(`SELECT * FROM ${S}._ligne ORDER BY id`)).rows, (await pg.query(`SELECT "ligneId" FROM ${S}.person WHERE id = '${id(80)}'`)).rows]);
  const appelsAvant = await appels();
  geste = await openGesture(executor, S);
  await keepDefinitions(executor, S, geste, [{ table: 'objectMetadata', ids: [id(302), id(303)] }]);
  await keepRecords(executor, S, geste, '_appel');
  await keepRecords(executor, S, geste, '_ligne');
  await keepRecords(executor, S, geste, 'person', ['ligneId']);
  await pg.exec(`ALTER TABLE ${S}.person DROP COLUMN "ligneId"; DROP TABLE ${S}._appel; DROP TABLE ${S}._ligne; DELETE FROM core.application`);
  constat('app : nommée dans la liste', (await listGestures(executor, S))[0].apps.join() === 'Téléphonie');
  rendu = await rendre(geste);
  constat('app désinstallée : refusée, avec son nom', rendu.erreur === 'app_a_reinstaller' && rendu.message === 'Téléphonie', JSON.stringify(rendu));
  constat('app désinstallée : la copie reste', (await listGestures(executor, S)).length === 1);
  await installer(310);
  rendu = await rendre(geste);
  constat('app réinstallée : 3 fiches et 1 lien rendus', rendu.fiches === 3 && rendu.valeurs === 1, JSON.stringify(rendu));
  constat('app réinstallée : fiches et liens identiques', (await appels()) === appelsAvant, await appels());

  await pg.exec(`INSERT INTO core."frontComponent" VALUES ('${id(330)}', '${ESPACE}', NULL)`);
  geste = await openGesture(executor, S);
  await keepDefinitions(executor, S, geste, [{ table: 'fieldPermission', ids: [id(30)] }]);
  await pg.exec(`DELETE FROM core."fieldPermission"; DELETE FROM core.role`);
  constat('rien à rendre : dit, et la copie reste', (await rendre(geste)).erreur === 'rien_a_rendre' && (await listGestures(executor, S)).length === 1);
  await pg.exec(`DELETE FROM ${S}."_veridianCorbeille"`);

  const champ = await openGesture(executor, S);
  await keepDefinitions(executor, S, champ, [{ table: 'fieldMetadata', ids: [id(20)] }]);
  await keepRecords(executor, S, champ, '_chantier', ['montantAmountMicros']);
  await pg.exec(`DROP TABLE ${S}."_chantier" CASCADE`);
  constat('champ d’un objet supprimé ensuite : refusé, l’objet d’abord', (await rendre(champ)).erreur === 'table_absente');
  constat('refus : la copie reste', (await listGestures(executor, S)).length === 1);
} catch (e) {
  console.log(`ECHEC erreur imprévue : ${e.message}`);
  rate = 1;
}
console.log(rate ? 'EPREUVE ROUGE' : 'EPREUVE CONFORME');
process.exit(rate);
