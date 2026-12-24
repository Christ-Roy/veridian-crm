# Registre clean-room des fonctions Enterprise

Règle (CLAUDE.md §2, parente et Robert, 29/11/2026) : une fonction sous `/* @license Enterprise */` ne se modifie, ne se
copie ni ne se lit. Elle se réécrit dans des fichiers neufs, à partir d'une spec fonctionnelle écrite sans le code EE
(documentation publique, comportement observé à l'écran), par un agent qui n'a jamais lu le code EE de cette fonction.

Ce registre dit, pour chaque fonction, qui a lu quoi et quand. Un agent ou une session inscrit ici a l'interdiction de
réécrire la fonction concernée.

## Fonctions Enterprise visibles dans l'interface (inventaire du 29/11/2026)

| Fonction | Code EE (chemins, non lus) | Statut | Lectures du code EE |
|---|---|---|---|
| SSO OIDC/SAML | `engine/core-modules/sso` | inutile : le Veridian Hub fait le SSO | aucune |
| Audit Logs | `engine/core-modules/event-logs` | indisponible (exige aussi ClickHouse) | aucune |
| Règles de validation | `engine/metadata-modules/validation-rule`, `flat-validation-rule` | à réécrire, candidate n° 1 | aucune |
| Chemins entre fiches liées | `engine/metadata-modules/related-record-path` | à réécrire | aucune |
| Partage d'enregistrements | `engine/permissions/record-share` | à réécrire, candidate n° 2 | aucune |
| Permissions par ligne (RLS) | `engine/permissions/rls`, `metadata-modules/row-level-permission-predicate`, front `SettingsRolePermissionsObjectLevelRecordLevelSection.tsx` | à réécrire | voir incident du 29/11 |
| Enregistrements privés | `engine/permissions/private-record` | à réécrire | aucune |
| Rôles personnalisés | front `modules/settings/roles` (EE) | à réécrire | aucune |
| Fournisseurs IA personnalisés, usage IA | `engine/core-modules/usage`, `usage-limit` | remplacé par le relais IA du Hub (BYO key) | aucune |
| Console Logs | `engine/core-modules/event-logs` | coupée (pas de ClickHouse) | aucune |
| Facturation Stripe | `engine/core-modules/billing`, `billing-webhook` | inutile (`IS_BILLING_ENABLED=false`) | aucune |

## Incidents de lecture

- **29/11/2026, RLS.** L'agent « Retirer les cadenas premium du CRM », lancé par la session CRM `a5d616a8`, a lu une
  partie de `packages/twenty-front/src/modules/settings/roles/role-permissions/object-level-permissions/object-form/components/SettingsRolePermissionsObjectLevelRecordLevelSection.tsx`
  (`sed`, `grep`) avant d'en vérifier l'en-tête, puis l'a modifié. Le fichier a été restauré à l'identique de HEAD avant
  tout commit, et le caller AGPL a été adapté à sa place.
  Exclus de la réécriture RLS : cet agent et la session CRM `a5d616a8`. La réécriture partira d'une spec fonctionnelle
  écrite sans le code EE, et sera confiée à un agent neuf.
- **24/12/2026, type UsageSpenders.** La session CRM `a5d616a8` a affiché par `cat`, avant d'en vérifier l'en-tête,
  `packages/twenty-server/src/engine/core-modules/usage/types/usage-spenders.type.ts` (type de 8 lignes, six champs
  facultatifs), en cherchant les champs d'un objet déjà lu par l'exécuteur AGPL. Rien n'en est repris : le journal
  `VERIDIAN_CODE_REFUSE` n'emploie que `spenders.logicFunctionId` et `spenders.workflowId`, déjà lus dans
  `logic-function-executor.service.ts` (AGPL). Aucun fichier EE n'est modifié ; `check-ee-integrity.sh` le prouve au push.
  Exclus de toute réécriture de l'usage ou de la facturation : la session `a5d616a8`.
