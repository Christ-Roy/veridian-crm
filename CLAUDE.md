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
tous deux par `ensureCrmWorkspace` du Hub (provisioning signé). Une signature du Hub ne sert qu'une fois.
**Dépôt public** : ni adresse, ni liste de failles (rapports : `~/.claude/releves/`).
**Impersonate natif :** refusé entre espaces : `hub open` ; sous emprunt, rien qui survive (26/11).
**Accès agent, jetables, plugins :** skill `twenty-cli`, clés jamais affichées.
**Coupé (parente, 08/11/2026) :** e-mailing de Twenty (Notifuse fait foi), console Logs (pas de ClickHouse, voulu),
code client hors liste blanche (`VERIDIAN_LOGIC_FUNCTION_ALLOW`, ROB-235), installation d'app hors couples `VERIDIAN_APP_INSTALL_ALLOW` (VER-173) ou catalogue `VERIDIAN_CATALOGUE` (listé, vérifié, rien d'imposé, Robert 26/11), réglages en base.

## 1bis. Le natif v2.56.1, à utiliser avant d'écrire (inventaire du 08/11/2026)

| Brique | Natif | Licence | Usage Veridian |
|---|---|---|---|
| Clés API | `createApiKey(name, expiresAt, roleId)` + `generateApiKeyToken` ; une clé porte un rôle | AGPL | accès agent : rôle Admin, sans droit de publier du code d'app |
| Webhooks | `createWebhook(targetUrl, operations, secret, roleId)`, HMAC SHA-256 du corps, filtrés par rôle ; SSRF bloqué sauf `OUTBOUND_HTTP_ALLOWED_INTERNAL_HOSTS` | AGPL | accès agent |
| API | REST `/rest/*`, GraphQL `/graphql` et `/metadata`, sur l'hôte du workspace ou le domaine nu avec une clé | AGPL | |
| MCP | `POST /mcp` (JSON-RPC, clé API ou OAuth) ; Paramètres > AI > MCP | AGPL | la porte MCP du Hub y entre avec son JWT (`veridian-hub-mcp/`, CONTRAT-MCP) |
| Serveur OAuth | `/.well-known/oauth-authorization-server`, `/oauth/register` (enregistrement dynamique), `/oauth/token` | AGPL | piste du Hub registre OAuth (Academy) |
| CLI `twenty` (npm, MIT) | `api`, `metadata`, `data`, `app` | MIT | `~/.local/twenty-cli`, lancé par `~/bin/twenty` |
| SDK (`twenty-sdk`) | apps : objets, fonctions, composants front | MIT | plugins : `Veridian-site/veridian-crm-apps` (`twenty-admin app:install`) |
| IA | chat, agents, compétences, actions IA des workflows, derrière le drapeau `AI` ; fournisseurs d'instance (`AI_PROVIDERS`) | AGPL | seul fournisseur « veridian » (Hub), identité signée par appel (VER-203) |
| Workflows | déclencheurs, actions données, HTTP, email (driver), code | AGPL | email inerte (`EMAIL_DRIVER=logger`) |
| Facturation | Stripe, plans, crédits, `usage-limit` : 211 fichiers Enterprise | EE | inutilisable : `IS_BILLING_ENABLED=false`, aucune limite appliquée sans elle |
| SSO OIDC/SAML | module `sso` | EE | interdit ; le rebond Hub le remplace |
| Workspaces | multi-workspace par sous-domaine, provisioning par nos routes Hub | AGPL | |

**Plans :** `veridian-hub/docs/PRICING-VERIDIAN.md` : aucune limite, aucun écran de facturation.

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
- **Naissance d'un espace (Robert, 27/11) :** drapeaux natifs et apps de base posés à la création (`constants/veridian-native-feature-flags.constant.ts`, `VERIDIAN_BASE_APPS`) ; espaces existants jamais touchés.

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
| `preuve-redemarrage-redis.py`, `preuve-cors.py`, `preuve-espace-public.py` | Redis sans perte ; CORS fermé ; nom seul sans session | prod (26/11) |
| `adresses-personnes.sh` (pre-push, CI) | aucune adresse de personne dans ce dépôt PUBLIC | trois cas, code 1 |
| `preuve-installation-app.py`, `preuve-apps-de-base.py` | garde d'installation (VER-173), 3 apps de base et drapeaux natifs à la naissance | jetable, prod (26/11) |
| `preuve-editeur-apps.py`, `mutations-editeur-apps.sh`, `-modules-natifs.sh` | seul le jeton d'éditeur publie | sabotages (30/11) |
| `preuve-stockage-s3.py` | fichier relu à l'identique sur Garage | ECONNREFUSED (30/11) |
| `preuve-csp.py <jetable> --attendu report\|enforce` | CSP (VER-265) : connexion Hub, `onerror` | spec `'unsafe-inline'` |
| `sous-domaine-hub.veridian.spec.ts` | sous-domaine = nom du Hub | sabotage |
| `initiative-ia.veridian.spec.ts`, `mutations-initiative-ia.sh` | initiative IA (VER-278) | 10 sabotages (29/11) |
| `AiChatConnectClaudeMessage.veridian.spec.tsx`, `mutations-connecter-claude.sh` | « Connecter Claude » | 5 sabotages (30/11) |
| `mutations-libelle-mcp.sh` | libellé MCP unique | 3 sabotages (30/11) |
| `parcours-staging.py` « domaine nu » | intermittent, préexistant | rejeu |
| `naissance-natif.veridian.spec.ts`, `mutations-naissance.sh` | drapeaux natifs | 4 sabotages (27/11) |
| `veridian-hub-oidc/__tests__/*.veridian.spec.ts`, `mutations-oidc-hub.sh` | OIDC du Hub (VER-275) | 14 sabotages (11/12) |
| `compte-service.veridian.spec.ts`, `mutations-compte-service.sh` | jeton de compte de service du Hub, admin seul (VER-283) | 14 sabotages (12/12) |
| `capture-sortante.sh <c> <s>` (nœud) | silence réseau | IP directe, code 1 |
| `workspace-cache-revocation.veridian.spec.ts`, `preuve-revocation-cle.py` | révocation propagée aux copies | prod (06/12), code 1 avant correctif |

Codes : 0 vrai, 1 faux, 2 non abouti. Parcours de prod : `scripts/ci/parcours-node02.sh <dossier>` (Chromium sur node02, secret par stdin).

Avec `lourd` : `nx run twenty-shared:build` avant toute spec. Session : `POST /metadata`, `credentials: 'include'`,
`x-twenty-session-cookie: 1`.

## 5. Construire et déployer

- **Image : par la CI** (`veridian-crm-ci.yaml`, nos runners) : `ghcr.io/christ-roy/veridian-crm:<branche>-<sha7>`. Head `[skip ci]` : `gh workflow run veridian-crm-ci.yaml --ref staging`.
- **Ne déployer qu'un run vert EN ENTIER** : l'image se construit en parallèle des tests (24/11).
- `[skip ci]` si le produit ne bouge pas : un push normal annule la CI en cours.
- **Déployer :** tag dans `deploy/crm-staging.nomad.hcl` (source : `~/nomad-veridian/jobs/SOURCES.tsv`), commit, push, puis
  `echo oui | timeout 280 nomad-v deploy deploy/crm-staging.nomad.hcl` (garde anti-recul : commit distant requis ; sans `echo oui`, le verrou global reste pris).
- **Job prod `crm` : seule source `deploy/crm-prod.nomad.hcl`** (`SOURCES.tsv`). Tronc `staging` ; le garde lit `origin/main` pour la prod : avancer `main` sur `staging` (ff) avant de déployer.
- **Prod :** base `twenty` sur la grappe `pg-saas` (Patroni, `172.26.64.1:15432`) ; job `crm` : `redis`, `stack` (serveur, prestart qui attend base et Redis) en 2 copies
  roulantes, santé active Traefik, `shutdown_delay` 30 s ; `worker` 1 copie. Réservations
  par `infra` (non reprenable + 30 à 50 %, plafond = pointe × 1,5). Jamais de base sur `rise`.
- **pg-saas :** budget 24 connexions (pool 8 serveur, 4 worker) ; check Nomad `base` sans redémarrage ; santé Traefik 3 s.
- **Piège (08/11/2026) :** derrière Traefik par le tailnet, `TRUST_PROXY` doit inclure `100.64.0.0/10`, sinon Twenty se croit en
  http et refuse le cookie de session : le rebond du Hub finit sur la page de connexion. Le parcours le vérifie.
- **AGPL :** `scripts/agpl/publier-source.sh <commit>` avant chaque image de prod (`--essai` pour voir sans pousser).
- **Piège IA (23/11) :** changer `VERIDIAN_AI_DISABLED` exige `scripts/ci/invalider-cache-roles.sh <job>` (cache Redis des rôles figé).
- Après un sync amont, rejouer `scripts/ci/marque.sh <icon.svg du Hub>`.
- **Fichiers sur Garage (30/11) :** S3, bucket `crm`/`crm-staging`, passerelle lue par le service Nomad `garage-s3` ; retour : `STORAGE_TYPE=local`. `stack` en 2 copies (ovh-prod, app-01 : `meta.zone` distinct, sans canari, comme le Hub).
- **Tags Traefik :** à count ≥ 2, un tag existant ne change pas (garde) : ajouter un router neuf.

## 6. Sync amont

Procédure dans `VERIDIAN-PATCHES.md`. Après un sync, supprimer les workflows amont réapparus (aucun runner GitHub hébergé).
