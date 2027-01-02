# CRM Veridian : référence d'API et des deux CLI

> Généré par `python3 scripts/ci/api-reference.py --ecrire` depuis le code (contrôleurs du serveur, outils MCP Veridian,
> registre `cli/twenty_admin.py`). Ne pas éditer à la main : le push est refusé si ce fichier diffère de ce que l'on régénère.

## Deux CLI, un seul code (`cli/twenty_admin.py`)

| | `twenty-admin` (Veridian) | `veridian-crm` (client) |
|---|---|---|
| Qui | l'opérateur, sur le bastion | un client, un script, son IA |
| Authentification | routes du Hub signées (jeton du compte de service en prod, HMAC en staging), emprunt du Hub, clés rangées au coffre | sa clé API Twenty : `TWENTY_API_KEY` (et `TWENTY_API_URL`, défaut `https://crm.app.veridian.site`) |
| Portée | toute l'instance | son espace, selon le rôle de sa clé |
| Refus | — | toute commande d'administration, AVANT tout appel réseau ; ne lit jamais le coffre de Veridian |

Installation : `ln -s $PWD/cli/twenty-admin ~/bin/twenty-admin` (bastion), `ln -s $PWD/cli/veridian-crm ~/bin/veridian-crm` (client).
Les commandes communes prennent, côté opérateur, `--espace <sous-domaine>` (clé rangée par `agent:grant`).
Codes de sortie : 0 fait, 1 refusé ou faux, 2 erreur ou non abouti. Côté Hub, `veridian crm <outil>` passe par la porte MCP.

Espace as code : `twenty-admin appliquer <fichier> [--a-blanc]`, format dans `docs/ESPACE-AS-CODE.md`.

## Commandes `twenty-admin`

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `admins-plateforme` | Administrateurs de plateforme d'un espace : lire (sans --json) ou accorder/retirer (--json). | `GET /api/hub/workspace-admins`<br>`POST /api/hub/workspace-admins` |
| `agent:grant` | Clé API rôle Admin (et webhook signé) d'un espace, rangées dans le coffre, jamais affichées. | `POST /api/sso/issue-magic-link`<br>`GET /api/hub/users`<br>`POST /metadata` |
| `agent:preuve` | Parcours réel : clé, appel REST, webhook signé reçu, révocation. | `POST /api/sso/issue-magic-link`<br>`GET /api/hub/users`<br>`POST /metadata`<br>`/rest/*` |
| `agent:revoke` | Révoque la clé et le webhook rangés, retire leurs variables. | `POST /api/sso/issue-magic-link`<br>`GET /api/hub/users`<br>`POST /metadata`<br>`/rest/*` |
| `agent:test` | La clé rangée d'un espace répond en REST et en MCP. | `POST /mcp`<br>`/rest/*` |
| `app:auto` | Mise à niveau automatique native d'un plugin installé (--off pour couper). | `POST /metadata` |
| `app:construire` | Construit un plugin par lourd (Node 24) et rapatrie tarball et manifeste (aucun appel au CRM). | aucun appel au CRM |
| `app:etat` | Versions installées des plugins par espace rangé. | `POST /metadata` |
| `app:install` | Installe ou met à jour un plugin publié ; valeurs SELECT photographiées avant et après. | `POST /metadata`<br>`/rest/*` |
| `app:publier` | Publie la version du package.json d'un plugin au registre privé de l'instance. | `POST /metadata` |
| `app:retard` | Détecteur : installations en retard sur la version publiée (0 / 1 / 2). | `POST /metadata` |
| `appliquer` | Espace as code : applique un fichier YAML ou JSON (membres attendus, plugins, objets, champs, données d'amorce). Rejouable : ne refait que ce qui manque. --a-blanc : le plan seul. | `GET /api/users/by-email`<br>`POST /api/sso/issue-magic-link`<br>`GET /api/hub/users`<br>`POST /metadata`<br>`/rest/*` |
| `compte:mail` | Profil mail et agenda IMAP, SMTP, CalDAV d'un membre (testé par Twenty avant d'être gardé). | `POST /api/sso/issue-magic-link`<br>`GET /api/hub/users`<br>`POST /metadata` |
| `corbeille:lister` | Objets, champs, vues, automatisations et apps supprimés d'un espace, fiches fusionnées, encore récupérables. | `GET /api/veridian/workspaces/:workspaceId/corbeille` |
| `corbeille:restaurer` | Rend tout ce qu'un geste de suppression ou de fusion a emporté, données comprises. | `POST /api/veridian/workspaces/:workspaceId/corbeille/:geste/restore` |
| `creds:retirer` | Retire du coffre les seules variables nommées d'un espace (aucun appel). | aucun appel au CRM |
| `espace:plan` | Pose le plan d'un espace (normalement poussé par le Hub, CONTRAT-BILLING v2). | `POST /api/tenants/update-plan` |
| `espace:provisionner` | Crée l'espace d'un compte à adresse prouvée (ce que fait le Hub à la première ouverture). | `POST /api/tenants/provision` |
| `espace:reprendre` | Lève la suspension d'un espace. | `POST /api/tenants/resume` |
| `espace:restaurer` | Rend un espace supprimé en différé, dans son état d'avant. | `POST /api/tenants/:tenantId/restore` |
| `espace:supprimer` | Supprime un espace : irréversible, ou récupérable avec --differe ; --confirm <tenant> une seconde fois. | `DELETE /api/tenants/:tenantId` |
| `espace:suspendre` | Suspend un espace : plus aucun accès. | `POST /api/tenants/suspend` |
| `jetable:creer` | Espace jetable (en prod par le Hub, compte de test prouvé) et sa clé Admin rangée. | `POST /api/tenants/provision`<br>`POST /api/sso/issue-magic-link`<br>`GET /api/hub/users`<br>`POST /metadata` |
| `jetable:retirer` | Supprime un espace créé par jetable:creer (refuse tout autre). | `DELETE /api/tenants/:tenantId`<br>`POST /api/hub/users/sync`<br>`GET /api/hub/users` |
| `lien` | Lien de connexion signé pour un compte (diagnostic ; en prod, l'entrée passe par l'emprunt du Hub). | `POST /api/sso/issue-magic-link` |
| `membre:rattacher` | Rattache un compte du Hub à un espace par son identifiant : --json. | `POST /api/veridian/workspaces/:workspaceId/attach-member` |
| `membre:retirer` | Retire un membre d'un espace. | `POST /api/tenants/:tenantId/remove-member` |
| `membre:role` | Applique le rôle d'un membre porté par le Hub (owner, admin, member) : --json. | `POST /api/hub/members/role` |
| `membre:synchroniser` | Ajoute ou met à jour un membre d'un espace par son tenant (adresse prouvée) : --json. | `POST /api/tenants/:tenantId/sync-member` |
| `org:synchroniser` | Applique le document d'organisation du Hub (--json) ou lit sa version (sans --json). | `POST /api/hub/organisations/sync`<br>`GET /api/hub/organisations/sync` |
| `run` | Lance le CLI natif `twenty` avec la clé rangée : run <espace> -- api rest /rest/companies. | `POST /graphql`<br>`POST /metadata`<br>`/rest/*` |
| `utilisateur` | Un compte du CRM par son adresse et ses espaces. | `GET /api/users/by-email` |
| `utilisateur:synchroniser` | Pousse un compte du Hub (nom, adresse, suppression) : --json. | `POST /api/hub/users/sync` |
| `utilisateurs` | Les comptes du CRM reliés au Hub (adresse, hub_user_id). | `GET /api/hub/users` |
| `workspaces` | Espaces reliés au Hub d'un compte (ou de tous) : sous-domaine, nom, rôle, plan, statut, tenant. | `GET /api/users/by-email`<br>`GET /api/hub/users` |

## Commandes communes aux deux

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `graphql` | Requête GraphQL sur les données de l'espace (/graphql). | `POST /graphql` |
| `import` | Création en masse (JSONL ou CSV) par lots : import companies fichier.jsonl. | `/rest/*` |
| `liens-ia` | Liens d'installation de l'assistant IA (Claude, MCP) servis par le CRM. | `GET /veridian/ia/liens` |
| `metadata` | Requête GraphQL sur le modèle de l'espace : objets, champs, vues, rôles (/metadata). | `POST /metadata` |
| `moi` | L'espace de la clé (identifiant, sous-domaine, nom). | `POST /metadata` |
| `outil` | Exécute un outil MCP : outil search_records --json '{"query": "ACME"}'. | `POST /mcp` |
| `outils` | Outils MCP ouverts à la clé (nom et description). | `POST /mcp` |
| `rest` | Appel REST natif : rest GET /rest/companies?limit=5, rest POST /rest/people --json '{...}'. | `/rest/*` |
| `sante` | Le serveur et sa base répondent (contrôles de santé publics). | `GET /healthz`<br>`GET /healthz/base` |

## Routes Veridian

| Méthode | Route | Fichier | Couverte par |
|---|---|---|---|
| POST | `/api/csp` | `packages/twenty-server/src/engine/core-modules/veridian-csp/controllers/veridian-csp.controller.ts` | machine : rapports CSP envoyés par le navigateur (report-uri), lus dans les journaux |
| POST | `/api/hub/api-keys/create` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | machine : page « Clés API » du Hub (VER-276), personne relue à chaque appel ; CLI : agent:grant, agent:revoke |
| POST | `/api/hub/api-keys/list` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | machine : page « Clés API » du Hub (VER-276), personne relue à chaque appel ; CLI : agent:grant, agent:revoke |
| POST | `/api/hub/api-keys/revoke` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | machine : page « Clés API » du Hub (VER-276), personne relue à chaque appel ; CLI : agent:grant, agent:revoke |
| POST | `/api/hub/members/role` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin membre:role` |
| GET | `/api/hub/organisations/sync` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin org:synchroniser` |
| POST | `/api/hub/organisations/sync` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin org:synchroniser` |
| GET | `/api/hub/users` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin agent:grant`, `twenty-admin agent:preuve`, `twenty-admin agent:revoke`, `twenty-admin appliquer`, `twenty-admin compte:mail`, `twenty-admin jetable:creer`, `twenty-admin jetable:retirer`, `twenty-admin utilisateurs`, `twenty-admin workspaces` |
| POST | `/api/hub/users/sync` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin jetable:retirer`, `twenty-admin utilisateur:synchroniser` |
| GET | `/api/hub/workspace-admins` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin admins-plateforme` |
| POST | `/api/hub/workspace-admins` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin admins-plateforme` |
| POST | `/api/sso/issue-magic-link` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin agent:grant`, `twenty-admin agent:preuve`, `twenty-admin agent:revoke`, `twenty-admin appliquer`, `twenty-admin compte:mail`, `twenty-admin jetable:creer`, `twenty-admin lien` |
| DELETE | `/api/tenants/:tenantId` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin espace:supprimer`, `twenty-admin jetable:retirer` |
| POST | `/api/tenants/:tenantId/remove-member` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin membre:retirer` |
| POST | `/api/tenants/:tenantId/restore` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin espace:restaurer` |
| POST | `/api/tenants/:tenantId/sync-member` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin membre:synchroniser` |
| POST | `/api/tenants/provision` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin espace:provisionner`, `twenty-admin jetable:creer` |
| POST | `/api/tenants/resume` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin espace:reprendre` |
| POST | `/api/tenants/suspend` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin espace:suspendre` |
| POST | `/api/tenants/update-plan` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin espace:plan` |
| GET | `/api/users/by-email` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin appliquer`, `twenty-admin utilisateur`, `twenty-admin workspaces` |
| POST | `/api/veridian/workspaces/:workspaceId/attach-member` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin membre:rattacher` |
| GET | `/api/veridian/workspaces/:workspaceId/corbeille` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin corbeille:lister` |
| POST | `/api/veridian/workspaces/:workspaceId/corbeille/:geste/restore` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | `twenty-admin corbeille:restaurer` |
| POST | `/apps/veridian/actions/:target/:action` | `packages/twenty-server/src/engine/core-modules/veridian-delegation/controllers/veridian-delegation.controller.ts` | machine : action déléguée d'un composant front ; CLI : outil MCP de l'app ou `rest` |
| POST | `/apps/veridian/actions/state` | `packages/twenty-server/src/engine/core-modules/veridian-delegation/controllers/veridian-delegation.controller.ts` | machine : composants front des apps déléguées, avec la session du membre ; CLI : outil MCP de l'app |
| GET | `/auth/hub/connexion` | `packages/twenty-server/src/engine/core-modules/veridian-hub-oidc/controllers/veridian-hub-oidc.controller.ts` | écran : connexion par le Hub (OIDC, code + PKCE) dans le navigateur |
| GET | `/auth/hub/deconnexion` | `packages/twenty-server/src/engine/core-modules/veridian-hub-oidc/controllers/veridian-hub-oidc.controller.ts` | écran : déconnexion par le Hub dans le navigateur |
| POST | `/auth/hub/deconnexion-canal` | `packages/twenty-server/src/engine/core-modules/veridian-hub-oidc/controllers/veridian-hub-oidc.controller.ts` | machine : déconnexion back-channel envoyée par le Hub (jeton signé) |
| GET | `/auth/hub/retour` | `packages/twenty-server/src/engine/core-modules/veridian-hub-oidc/controllers/veridian-hub-oidc.controller.ts` | écran : retour OIDC du Hub dans le navigateur |
| GET | `/auth/token` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | écran : rebond de connexion du navigateur (jeton à usage unique) ; CLI : `lien` |
| GET | `/healthz/base` | `packages/twenty-server/src/engine/core-modules/veridian-pg/controllers/database-health.controller.ts` | `veridian-crm / twenty-admin sante` |
| POST | `/rest/veridian-gmail/synchroniser` | `packages/twenty-server/src/engine/core-modules/veridian-gmail-envoi/controllers/veridian-gmail-envoi.controller.ts` | écran : boîtes Gmail du Hub en comptes d'envoi, session réelle seule (ni clé ni emprunt), chaque message validé à la main (VER-296) |
| GET | `/veridian/gmail/retour` | `packages/twenty-server/src/engine/core-modules/veridian-gmail-envoi/controllers/veridian-gmail-envoi.controller.ts` | écran : retour de la fenêtre « Connecter Gmail » du Hub, prévient la page puis se ferme |
| GET | `/veridian/ia/liens` | `packages/twenty-server/src/engine/core-modules/veridian-ia/controllers/liens-installation.controller.ts` | `veridian-crm / twenty-admin liens-ia` |
| GET | `/welcome` | `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` | écran : page d'arrivée du rebond du Hub dans le navigateur |

## API native de Twenty (AGPL), par préfixe

| Préfixe | Routes | Couverture |
|---|---|---|
| `/.well-known/*` | 5 | sans commande : machine : découverte OAuth et MCP lue par les clients |
| `/application-registration-claim*` | 1 | sans commande : écran : revendication d'un enregistrement d'app par son éditeur |
| `/apps/*` | 2 | sans commande : machine : connexions OAuth des apps installées, appelées par le navigateur ou le fournisseur |
| `/auth/*` | 13 | sans commande : écran : connexions Google, Microsoft et apps tierces dans le navigateur (OAuth) |
| `/client-config*` | 1 | sans commande : machine : configuration lue par l'interface au chargement |
| `/emailing/*` | 6 | sans commande : machine : suivi et désinscription des campagnes (coupées chez Veridian, Notifuse fait foi) |
| `/file-upload/*` | 1 | sans commande : écran : téléversement depuis l'interface |
| `/file/*` | 2 | sans commande : écran : fichiers servis à l'interface (ancien chemin) |
| `/files/*` | 1 | sans commande : écran : fichiers servis à l'interface ; CLI : champs fichier lus par `rest` |
| `/graphql (POST)` | 1 | `twenty-admin run`, `veridian-crm / twenty-admin graphql` |
| `/healthz (GET)` | 1 | `veridian-crm / twenty-admin sante` |
| `/mcp (POST)` | 1 | `twenty-admin agent:test`, `veridian-crm / twenty-admin outil`, `veridian-crm / twenty-admin outils` |
| `/metadata (POST)` | 1 | `twenty-admin agent:grant`, `twenty-admin agent:preuve`, `twenty-admin agent:revoke`, `twenty-admin app:auto`, `twenty-admin app:etat`, `twenty-admin app:install`, `twenty-admin app:publier`, `twenty-admin app:retard`, `twenty-admin appliquer`, `twenty-admin compte:mail`, `twenty-admin jetable:creer`, `twenty-admin run`, `veridian-crm / twenty-admin metadata`, `veridian-crm / twenty-admin moi` |
| `/oauth/*` | 5 | sans commande : machine : serveur OAuth natif pour clients MCP (enregistrement dynamique, jeton) |
| `/open-api/*` | 2 | sans commande : machine : schéma OpenAPI natif (lu par les générateurs) |
| `/public-assets/*` | 1 | sans commande : écran : ressources publiques des apps |
| `/rest/*` | 101 | `agent:preuve`, `agent:revoke`, `agent:test`, `app:install`, `appliquer`, `import`, `rest`, `run` |
| `/s/*` | 5 | sans commande : machine : déclencheurs HTTP des workflows (route-trigger), appelés par des tiers |
| `/webhooks/*` | 13 | sans commande : machine : déclencheurs de workflow et routes serveur appelés par des tiers |

## Outils MCP Veridian (`veridian-crm outil <nom>`, ou `veridian crm <nom>` par le Hub)

Servis par `POST /mcp` avec les outils natifs de Twenty (`veridian-crm outils` les liste tous, selon le rôle de la clé).

| Outil | Description |
|---|---|
| `apercu_espace` | Overview of the workspace for the caller: contacts, open opportunities, tasks due today, and what is waiting for them. Counts only what the caller can read. |
| `api_ecrire` | Create or update records with one GraphQL mutation (create, create many, update, update many by ids). Never deletes: use api_supprimer. Same rights as the member on screen. |
| `api_lire` | Read records with one GraphQL query on the workspace objects (people, companies, custom objects...): findMany, findOne, groupBy, duplicates, relations included. Same rights as the member on screen. No fragments, no introspection: use get_object_metadata for names. Prefer find_many_* for a simple list. |
| `api_supprimer` | Delete or destroy records (both go to the trash, kept 30 days, see restore_records) or merge them (final) with one GraphQL mutation, by ids only, 100 at most. Ask the user first. Same rights as the member on screen. |
| `find_duplicate_records` | Find the records that look like duplicates of given records (ids) or of values about to be created (data). Pass ids or data, not both. Merge with merge_many_*. |
| `get_my_permissions` | List the role ids and the settings permissions (which of the settings flags are granted) of the caller. Object and field access is read with find_many_* and list_roles. |
| `get_record_calendar_events` | List the calendar events linked to a record (person, company, opportunity...), like the Calendar tab. Shows what the caller sees on screen, calendar visibility included. |
| `get_record_email_threads` | List the email threads linked to a record (person, company, opportunity...), like the Emails tab. Shows what the caller sees on screen, mailbox visibility included. |
| `get_record_sharing` | Show who can see a record and how it is shared (private, shared with members or roles). Change shares with share_record. |
| `get_sync_status` | Show the synchronisation state of the mail and calendar channels of the caller: stage, status, last sync, throttling, followed folders. Never returns message or event content. |
| `get_workspace_settings` | Read the general settings of this workspace: name, subdomain, custom domain, status, trash retention, member count. |
| `list_api_keys` | List the active API keys of this workspace with their role and expiry. Audit of who has durable access. Never returns a key value. |
| `list_connected_accounts` | List the connected mail and calendar accounts the caller can use: address, provider, authentication status. Never returns credentials. |
| `restore_records` | Bring back records from the trash (soft-deleted), 100 at most per call. Undoes delete_many_*. |
| `retry_channel_sync` | Restart the mail and calendar synchronisation of a connected account. Safe to repeat, limited to one call per account and per minute. |
| `run_workflow` | Run the active version of a workflow now. Executes every action of the workflow with its real effects and cannot be undone: confirm with the user first. Draft and deactivated versions are refused. |
| `search_records` | Search across all objects by text, like the search bar. Returns record ids, labels and object names the caller can read. Use find_many_* for filters. |
