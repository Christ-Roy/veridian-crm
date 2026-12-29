import { type ObjectRecordBaseEvent } from 'twenty-shared/database-events';
import { capitalize } from 'twenty-shared/utils';

import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// Un champ sorti de l'historique (isAuditLogged false : le son et le texte d'un appel) n'y est plus copié, mais les copies
// d'avant y restaient après l'effacement, même fiche détruite. Quand quelqu'un vide ce champ ou supprime la fiche, les copies
// de CETTE fiche partent ; l'événement reste, avec son auteur et sa date (parente, 28/12/2026).
export type RequeteHistorique = (requete: string, parametres: unknown[]) => Promise<unknown>;

const vide = (valeur: unknown): boolean =>
  valeur === null ||
  valeur === undefined ||
  valeur === '' ||
  (Array.isArray(valeur) && valeur.length === 0);

export const champsAEffacer = (
  event: ObjectRecordBaseEvent,
  action: string,
  champsHorsHistorique: ReadonlySet<string>,
): string[] => {
  if (action === 'deleted') return [...champsHorsHistorique];
  if (action !== 'updated') return [];
  const diff = (event.properties.diff ?? {}) as Record<
    string,
    { before?: unknown; after?: unknown } | undefined
  >;

  return Object.entries(diff)
    .filter(
      ([champ, d]) =>
        champsHorsHistorique.has(champ) && !vide(d?.before) && vide(d?.after),
    )
    .map(([champ]) => champ);
};

export const effacerCopiesHistorique = async ({
  workspaceId,
  objet,
  events,
  action,
  champsHorsHistorique,
  historiquePropre,
  transaction,
}: {
  workspaceId: string;
  objet: { id: string; nameSingular: string };
  events: ObjectRecordBaseEvent[];
  action: string;
  champsHorsHistorique: ReadonlySet<string>;
  // L'objet a sa propre chronologie, donc une colonne target<Objet>Id.
  historiquePropre: boolean;
  // Ouverte seulement s'il y a une copie à effacer : ce code passe à chaque modification du CRM.
  transaction: (
    travail: (requete: RequeteHistorique) => Promise<void>,
  ) => Promise<unknown>;
}): Promise<void> => {
  if (champsHorsHistorique.size === 0) return;
  const fichesParChamps = new Map<string, string[]>();

  for (const event of events) {
    const champs = champsAEffacer(event, action, champsHorsHistorique).sort();

    if (champs.length === 0) continue;
    const cle = JSON.stringify(champs);

    fichesParChamps.set(cle, [
      ...(fichesParChamps.get(cle) ?? []),
      event.recordId,
    ]);
  }
  if (fichesParChamps.size === 0) return;
  const table = `"${getWorkspaceSchemaName(workspaceId)}"."timelineActivity"`;
  const propre = historiquePropre
    ? `"target${capitalize(objet.nameSingular)}Id" = ANY($2::uuid[]) OR `
    : '';

  await transaction(async (requete) => {
    for (const [cle, fiches] of fichesParChamps) {
      await requete(
        `UPDATE ${table} SET "properties" = jsonb_set("properties", '{diff}', ("properties"->'diff') - $1::text[])
         WHERE (${propre}("linkedRecordId" = ANY($2::uuid[]) AND "linkedObjectMetadataId" = $3::uuid))
           AND jsonb_typeof("properties"->'diff') = 'object' AND "properties"->'diff' ?| $1::text[]`,
        [JSON.parse(cle), fiches, objet.id],
      );
    }
  });
};
