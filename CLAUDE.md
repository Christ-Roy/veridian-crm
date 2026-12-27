# CLAUDE.md : Veridian CRM

Fork de `twentyhq/twenty`, base `twenty/v2.56.1`. Directives techniques de l'amont (Nx, tests, conventions) :
`CLAUDE-TWENTY.md`. Ce fichier prime en cas de conflit. Ce qui diffère de l'amont : `VERIDIAN-PATCHES.md`.

## 1. Vision

- **Le fork est notre logiciel** (Robert, 29/11/2026, remplace le 18/11). Lot 1 : les cartes de verrou Enterprise
  sortent de l'interface (`scripts/ci/interface-sans-commerce.sh`). Lot 2 : réécriture clean-room dans des fichiers
  neufs, code EE jamais ouvert. Les apps restent dans `veridian-crm-apps`. Tout écart avec l'amont figure dans
  `VERIDIAN-PATCHES.md`, sinon c'est une anomalie.
- **Rien ne sort sans décision.** Télémétrie, enrichissement, logos, iframes tierces, marketplace : coupés, et
  prouvés par capture réseau et navigateur (`VERIDIAN-PATCHES.md`). Un nouveau canal amont est une anomalie.
- **Staging d'abord, puis prod.** Staging : `crm.staging.veridian.site`, privé au tailnet. Prod : `crm.app.veridian.site` sur `ovh-prod`, base sur `pg-saas`, Hub de prod. `main` = `staging` à chaque mise en prod.

**Décisions (07/11/2026) :** base neuve (archive `~/veridian/archives/crm-decommission-2026-09-23/`) ; marque « Veridian CRM »
(calque au build, `.po` intacts), logo du Hub, mention « Basé sur Twenty, AGPL ».

**Décisions (08/11/2026) :** le plan vient du Hub par `POST /api/tenants/update-plan` (CONTRAT-BILLING v2 §3), stocké
sur le lien tenant avec `trial_status` et `trial_ends_at`, relus par `by-email` ; rien n'est limité ni mis en lecture seule.
Aucun fournisseur IA tiers (Robert) : `VERIDIAN_AI_DISABLED=true` coupe l'IA, MCP reste.
L'espace d'un compte prouvé se crée à la **première ouverture** depuis le Hub, ou par `hub app-access … --app twenty`,
tous deux par `ensureCrmWorkspace` du Hub (provisioning signé). Une signature du Hub sert une fois.
**Dépôt public** : ni adresse ni liste de failles (rapports : `~/.claude/releves/`).
**Impersonate natif :** vers un autre espace, ouvre l'emprunt du Hub (13/12).
**Gmail (19/12, VER-296) :** le compositeur natif envoie par le Hub (`gmail.send`), boîte = compte connecté sans jeton ; client Google natif : jetons à 7 jours (mode test).
**CLI (15/12) :** `cli/twenty_admin.py` = `twenty-admin` (opérateur) + `veridian-crm` (client). Route neuve = commande ou exemption motivée ; `docs/API.md` généré (`api-reference.py --ecrire`). Espace client par fichier : `appliquer` (`docs/ESPACE-AS-CODE.md`).
**Coupé (parente, 08/11/2026) :** e-mailing de Twenty (Notifuse fait foi), console Logs (pas de ClickHouse),
code client hors liste blanche (`VERIDIAN_LOGIC_FUNCTION_ALLOW`, ROB-235), installation d'app hors couples `VERIDIAN_APP_INSTALL_ALLOW` (VER-173) ou catalogue `VERIDIAN_CATALOGUE` (rien d'imposé, 26/11), réglages en base.

## 1bis. Le natif v2.56.1, à utiliser avant d'écrire (inventaire du 08/11/2026)

| Brique | Natif | Licence | Usage Veridian |
|---|---|---|---|
| Clés API | une clé porte un rôle | AGPL | accès agent : rôle Admin, sans droit de publier du code d'app |
| Webhooks | HMAC SHA-256 du corps, filtrés par rôle ; SSRF bloqué sauf `OUTBOUND_HTTP_ALLOWED_INTERNAL_HOSTS` | AGPL | accès agent |
| API, MCP | REST, `/graphql`, `/metadata`, `POST /mcp` : référence générée `docs/API.md` | AGPL | jeton d'app du Hub (aud `crm`) admis (13/12) ; porte MCP du Hub : JWT, CONTRAT-MCP |
| CLI `twenty` (npm, MIT) | `api`, `metadata`, `data`, `app` | MIT | `~/.local/twenty-cli`, lancé par `~/bin/twenty` |
| SDK (`twenty-sdk`) | apps : objets, fonctions, composants front | MIT | plugins : `Veridian-site/veridian-crm-apps` (`twenty-admin app:install`) |
| IA | chat, agents, compétences, actions IA des workflows, derrière le drapeau `AI` ; fournisseurs d'instance (`AI_PROVIDERS`) | AGPL | seul fournisseur « veridian » (Hub), identité signée par appel (VER-203) |
| Workflows | déclencheurs, actions données, HTTP, email (driver), code | AGPL | email inerte (`EMAIL_DRIVER=logger`) |
| Facturation | Stripe, plans, crédits, `usage-limit` : 211 fichiers Enterprise | EE | `IS_BILLING_ENABLED=false`, aucune limite (`veridian-hub/docs/PRICING-VERIDIAN.md`) |
| SSO OIDC/SAML | module `sso` | EE | interdit ; l'OIDC du Hub (`veridian-hub-oidc/`) le remplace |
| Workspaces | multi-workspace par sous-domaine, provisioning par nos routes Hub | AGPL | |


## 2. Licence : ligne rouge

Registre clean-room (fonctions réécrites, incidents, interdits) : `docs/claude/clean-room.md`.

Chaque fichier `/* @license Enterprise */` (685 en v2.56.1) est sous licence commerciale :

- ne jamais le modifier, ni le copier, ni le lire pour s'en inspirer ; ne jamais patcher `enterprisePlanService.isValid()` ;
- une fonction Enterprise voulue se réécrit en clean-room, dans un fichier neuf ;
- aucune clé Enterprise, aucun achat sans l'accord de Robert.

`scripts/ci/check-ee-integrity.sh` le vérifie au push et en CI. La limite de workspaces vit dans un fichier AGPL et se
patche légalement. AGPL : le code du fork reste public, le copyright d'origine reste dans les fichiers, le fork le dit.

## 3. Travailler dans ce dépôt

- Trunk sur `staging`, pas de PR.
- `docs/spec/` : base légale `AUDIT-LIMITE-EE-TWENTY.md`.
- Base : pas de table Veridian, liens Hub dans `core.keyValuePair`.
- **Naissance d'un espace (Robert, 27/11) :** drapeaux natifs et apps de base posés à la création (`constants/veridian-native-feature-flags.constant.ts`, `VERIDIAN_BASE_APPS`) ; espaces existants jamais touchés. Exception 23/12 : « Create company when adding a new person » désactivé à la naissance et partout (`desactiver-workflow-creer-societe.sh`) : son code, refusé (ROB-235), échouait à chaque personne.

## 4. Tests : ce qui prouve

| Commande | Prouve | Vue échouer |
|---|---|---|
| `check-ee-integrity.sh` | aucun fichier Enterprise touché | fichier modifié, code 1 |
| `patch-survival.sh` (`--statique` au pre-push) | chaque patch présent, `*.veridian.spec.ts` | limite remise à 5, code 1 |
| `mutations-connexion.sh` (CI) | connexion §6bis.8.0, domaine nu, identité, marque | à chaque CI |
| `HUB_API_SECRET=… parcours-staging.py <url> <dossier> <n> coupee|allumee` | identité, rebond, déconnexion, aucun hôte tiers ni nom amont | oui |
| `charge-staging.py <url> [n] [s]` | latence et débit par palier | mesure |
| `preuve-mcp-role.py` | rôle restreint tenu sur `/mcp` | `--sabotage` (23/11) |
| `preuve-retrait-membre.py`, `membres-orphelins.sh [job]` | un membre retiré n'enferme pas les autres | ancienne version (23/11) |
| `twenty-admin [--env prod] agent:preuve <ws> --email <membre>` | accès agent : clé Admin, REST, webhook signé reçu, révocation | secret faussé (08/11) |
| `scripts/ci/preuve-webhook-role.py <jetable>` | un webhook ne reçoit que ce que son rôle lit | `--sabotage`, code 1 (26/11) |
| `preuve-app-deleguee.py`, `preuve-reponse-mail.py` | app au premier jeton, réponse Mail sans membre | staging (26/11) |
| `preuve-admin-plateforme.py` | §5.23 : jamais owner, retrait du client gardé | 7 sabotages (27/11) |
| `preuve-organisation.py`, `-suspension.py`, `-suspension-deploiement.py`, `-identite.py` | VER-252, VER-254, VER-255 | sabotages |
| `admins-instance.py <env>`, `preuve-admins.py` | admins d'instance = `HUB_SERVER_ADMIN_HUB_USER_IDS` | codes 1 et 2 (25/11) |
| `scripts/ci/preuve-emprunt.py <jetable>` | l'emprunt lit ; ni clé, jeton, code OAuth, webhook, ni app OAuth | 7d4af31, 0a0f5cf : code 1 (26/11) |
| `mutations-signature-unique.sh`, `preuve-rejeu-signature.py`, `preuve-require-v2.py` | signature du Hub à usage unique, v2 seule (VER-264) | sabotages, prod (26/11) |
| `preuve-redemarrage-redis.py`, `-cors.py`, `-espace-public.py` | Redis sans perte, CORS fermé, nom seul sans session | prod (26/11) |
| `preuve-deux-workers.py`, `preuve-mail-worker.py` | jobs, crons, mails joués une fois | kill -9 (28/12) |
| `api-reference.py`, `test_api_reference.py` | API, CLI, `docs/API.md` alignés, sans fuite admin | 13 sabotages |
| `adresses-personnes.sh` (pre-push, CI) | aucune adresse de personne dans ce dépôt PUBLIC | trois cas, code 1 |
| `preuve-installation-app.py`, `preuve-apps-de-base.py` | garde d'installation (VER-173), 3 apps de base et drapeaux natifs à la naissance | jetable, prod (26/11) |
| `preuve-editeur-apps.py`, `mutations-editeur-apps.sh`, `-modules-natifs.sh` | seul le jeton d'éditeur publie | sabotages (30/11) |
| `preuve-stockage-s3.py`, `preuve-piece-jointe.py [--espace]`, `preuve-s3-pod.sh [ns] [pod]` | fichier, pièce jointe neuve et ancienne, objet écrit par le worker : relus sur Garage | ECONNREFUSED (30/11), `PREUVE_S3_SABOTAGE` code 2 |
| `preuve-csp.py <jetable> --attendu report\|enforce` | CSP (VER-265) : connexion Hub, `onerror` | spec `'unsafe-inline'` |
| `sous-domaine-hub.veridian.spec.ts` | sous-domaine = nom du Hub | sabotage |
| `initiative-ia.veridian.spec.ts`, `mutations-initiative-ia.sh` | initiative IA (VER-278) | 10 sabotages (29/11) |
| `AiChatConnectClaudeMessage.veridian.spec.tsx`, `mutations-connecter-claude.sh`, `-libelle-mcp.sh` | « Connecter Claude », libellé MCP unique | 8 sabotages (30/11) |
| `naissance-natif.veridian.spec.ts`, `mutations-naissance.sh` | drapeaux natifs | 4 sabotages (27/11) |
| `veridian-hub-oidc/__tests__/*.veridian.spec.ts`, `mutations-oidc-hub.sh` | OIDC du Hub (VER-275) | 14 sabotages (11/12) |
| `compte-service.veridian.spec.ts`, `mutations-compte-service.sh` | jeton de compte de service du Hub, admin seul (VER-283) | 14 sabotages (12/12) |
| `hub-rest-auth.veridian.spec.ts`, `mutations-jeton-app.sh`, `preuve-jeton-app.sh <hôte>` | jeton d'app du Hub (aud `crm`) : REST, GraphQL, MCP | 10 sabotages, prod (13/12) |
| `gmail-envoi.veridian.spec.ts`, `mutations-gmail-hub.sh` | Gmail par le Hub, sans doublon à l'import | 34 sabotages |
| `capture-sortante.sh <c> <s>` (nœud) | silence réseau | IP directe, code 1 |
| `workspace-cache-revocation.veridian.spec.ts`, `preuve-revocation-cle.py` | révocation propagée aux copies | prod (06/12), code 1 avant correctif |

Codes : 0 vrai, 1 faux, 2 non abouti. Parcours de prod : `parcours-node02.sh <dossier>` (compte e2e marqué, session d'épreuve du Hub, OIDC, naissance, 0 sonnerie).

Avec `lourd` : construire `twenty-shared`, `twenty-emails`, `twenty-client-sdk` avant les specs serveur. Session : `POST /metadata`, `credentials: 'include'`,
`x-twenty-session-cookie: 1`.

## 5. Construire et déployer

- **Image : par la CI** (`veridian-crm-ci.yaml`, nos runners) : `ghcr.io/christ-roy/veridian-crm:<branche>-<sha7>`. Relancer : `gh workflow run veridian-crm-ci.yaml --ref staging`.
- **Ne déployer qu'un run vert EN ENTIER** : l'image se construit en parallèle des tests (24/11).
- `[skip ci]` si le produit ne bouge pas (un push normal annule la CI en cours).
- **k3s depuis le 23/12** (`deploy/k8s/`, chart `veridian-app`) : déployer = commit de `image.tag` dans
  `deploy/k8s/valeurs-prod.yaml` (main), sans `[skip ci]` : `deploy/k8s` seul ne lance pas la CI. Argo CD lit la branche
  `deploiement` (`prod/`, `staging/`), écrite par `deploiement-k8s` seul (`gh workflow run` pour relancer). Préprod : `deploiement-crm` écrit seul le tag de `valeurs-staging.yaml` (CI verte). Retour arrière : `deploy/k8s/RECETTE.md`.
- **Nomad arrêté, jamais relancé à côté de k3s** (deux workers = chaque cron joué deux fois). `deploy/*.nomad.hcl` : archive du retour arrière.
- **Prod :** base `twenty` par `crm-pg.bases.svc` (TLS vérifié), Redis du namespace, 2 serveurs et 2 workers sur 2 zones ; la migration inscrit les crons.
- **pg-saas :** plafond de connexions 16 par serveur, 8 par worker (300 en tout)
- **Piège :** `TRUST_PROXY` inclut `100.64.0.0/10` (tailnet), sinon boucle de connexion.
- **Piège IA :** après `VERIDIAN_AI_DISABLED`, `scripts/ci/invalider-cache-roles.sh <job>` (cache figé).
- Après un sync amont, rejouer `scripts/ci/marque.sh <icon.svg du Hub>`.
- **Fichiers sur Garage :** S3, bucket `crm`/`crm-staging`, `garage-s3.garage.svc:3900` ; retour : `STORAGE_TYPE=local`.

## 6. Sync amont

Procédure dans `VERIDIAN-PATCHES.md`. Après un sync, supprimer les workflows amont réapparus (aucun runner GitHub hébergé).
