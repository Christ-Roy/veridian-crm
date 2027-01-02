# VERIDIAN-PATCHES.md : registre du fork

Base : `twenty/v2.56.1` (`60b63bd116`, 05/11/2026). Le fork est volontairement réduit à ce
tableau. Tout autre écart avec l'amont est une anomalie. Aucun fichier `/* @license Enterprise */`
n'y figure ; `scripts/ci/check-ee-integrity.sh` le prouve à chaque push.

## Patchs inline (fichiers AGPL ou MIT)

| Fichier | Patch | Pourquoi | Test qui casse s'il disparaît |
|---|---|---|---|
| `auth/constants/max-workspaces-without-organization-key.constant.ts` | `Number.MAX_SAFE_INTEGER` | lève la limite de 5 workspaces | `.veridian.spec.ts` voisin, `patch-survival.sh` |
| `twenty-shared/.../TwentyIconsBaseUrl.ts`, `getLogoUrlFromDomainName.ts`, `sign-in-up.service.ts` | URL vide, aucun logo déduit | domaines des sociétés et de l'email envoyés à twenty-icons.com, navigateur et serveur | `outbound-channels.veridian.spec.ts` |
| `twenty-shared/.../TwentyCompaniesBaseUrl.ts`, `create-company.service.ts` | URL vide, aucun appel | domaines des contacts importés envoyés à twenty-companies.com | `outbound-channels.veridian.spec.ts` |
| `compute-my-first-dashboard-widgets.util.ts` | iframe TradingView retirée | le navigateur de chaque utilisateur appelait tradingview.com | `outbound-channels.veridian.spec.ts` |
| `search-help-center-tool.ts` | coupé sauf `HELP_CENTER_SEARCH_ENABLED=true` | question de l'utilisateur envoyée à docs.twenty.com | `patch-survival.sh` |
| `veridian-hub-mcp/services/veridian-help-center-gate.service.ts` (neuf, `providers` de `veridian-hub-mcp.module.ts`) | au démarrage, ajoute `search_help_center` à `MCP_EXCLUDED_TOOL_NAMES` et le retire de `COMMON_PRELOAD_TOOLS`, deux collections amont exportées que `mcp-protocol.service.ts` et `mcp-instruction-builder.service.ts` lisent à chaque appel (aucun lecteur n'en prend de copie avant nous ; seule `AI_CHAT_TOOL_NAMES_TO_PRELOAD`, chat IA coupé, copie `COMMON_PRELOAD_TOOLS` à l'import) ; `mcp-excluded-tool-names.constant.ts` et `mcp-protocol.service.ts` sont rendus à l'identique de la base | l'amont n'a aucun interrupteur pour cet outil | `aide-en-ligne-hors-mcp.veridian.spec.ts` (vraies constantes et vraie liste servie par `McpProtocolService`), `mutations-aide-en-ligne.sh` (6 sabotages), `patch-survival.sh` |
| `auth.resolver.ts`, `api-key-role-write-access-policy.constant.ts`, `impersonation.resolver.ts` | repris de l'amont `8f367e0f62` | une session d'emprunt (impersonate) fabriquait des jetons et clés qui lui survivaient | `patch-survival.sh`, `preuve-emprunt.py` |
| `webhook-write-access-policy.constant.ts`, `api-key-write-access-policy.constant.ts`, `application-registration.resolver.ts` (écriture, rotation du secret) | Veridian, 26/11/2026, même règle que `8f367e0f62` | une session d'emprunt créait un webhook qui lui survivait, prolongeait une clé, enregistrait une app OAuth ou en tournait le secret | `patch-survival.sh`, `preuve-emprunt.py` (vu échouer sur `staging-0a0f5cf`) |
| `.nvmrc`, `packages/twenty-docker/twenty/Dockerfile` | repris de l'amont `7965651d5c`, `4f20f9792e` : Node 26.13.1, zlib, client PostgreSQL | correctifs de sécurité de l'image | CI (image construite) |
| `application-authorization.service.ts`, `oauth.service.ts`, `application-refresh-token-jwt-payload.type.ts`, `is-refresh-token-covered-by-authorization.util.ts` (neuf) | repris de l'amont `996bd83463` (#30269), 14/12/2026 | un jeton de rafraîchissement OAuth révoqué redevenait valide quand le membre réautorisait l'app | `is-refresh-token-covered-by-authorization.util.spec.ts` (deux sabotages vus échouer) |
| `core-modules/core-engine.module.ts` | importe le seul `VeridianModule` (`core-modules/veridian/`), qui réunit les nôtres | Hub seule source d'identité | `patch-survival.sh` |
| `core-modules/auth/auth.module.ts` | exporte `SignInUpService` | provisioning par le Hub | `patch-survival.sh` |
| `twenty-front/src/pages/auth/SignInUp.tsx` | `useRedirectToHubLogin()` | sans session, renvoi vers le Hub, navigation interne comprise | `patch-survival.sh` |
| `twenty-front/src/modules/auth/hooks/useAuth.ts` | déconnexion vers `/welcome?logout=1` | clic explicite : pose le cookie local, pas de reconnexion silencieuse (§6bis.8.0) | `patch-survival.sh` |
| `DefaultWorkspaceLogo.ts`, `OnboardingNetworkPreviewPeople.ts` (`twenty-front`) | image embarquée, avatar vide | le navigateur appelait twentyhq.github.io | `patch-survival.sh` |
| `domain-manager/hooks/useRedirect.ts` (`twenty-front`) | ne relance pas la navigation en cours | boucle sur le domaine nu : 607 navigations en 25 s, le rebond n'aboutissait jamais | `patch-survival.sh`, parcours |
| `MultiWorkspaceDropdownDefaultComponents.tsx`, `SettingsWorkspaceMembers.tsx`, `SettingsProfile.tsx`, `SettingsGeneral.tsx`, `MemberInfosTab.tsx`, `MemberNameFields.tsx`, `SettingsSecurityAuthProvidersOptionsList.tsx` (`twenty-front`) | retirés : Create Workspace, Invite user, onglet Invite, Delete account, Delete workspace, Invite by Link, 2FA locale (bascule, récupération ; au profil, rendue aux seuls administrateurs d'instance le 27/11 pour l'emprunt natif) ; nom d'un membre en lecture seule | ces actions appartiennent au Hub, le serveur les refuse déjà | `patch-survival.sh` |
| `logic-function-executor.service.ts` (`admitExecution`) + `veridian-coupures/is-logic-function-allowed-by-veridian.util.ts` | une fonction d'app ne s'exécute que pour un couple (espace, app) de `VERIDIAN_LOGIC_FUNCTION_ALLOW` ; variable absente ou vide : rien ; liste active : étapes Code des workflows refusées | en LOCAL, le code d'une app déposée par tout propriétaire d'espace tournait sur le serveur CRM et joignait pg-saas en TCP (ROB-235, 18/11/2026) ; le couple, car un identifiant d'app s'écrit dans un manifeste | `fonctions-app-autorisees.veridian.spec.ts`, `patch-survival.sh` |
| `logic-function-drivers/drivers/local/utils/build-local-child-process-node-flags.util.ts` | `--allow-addons` retiré : une fonction d'app tourne sous `--permission` sans module natif, processus enfant ni worker | un module natif sort du modèle de permissions de Node et lirait l'environnement du serveur (bases, secrets) ; aucune de nos apps n'en embarque (30/11/2026, chasse RCE) | `sans-modules-natifs.veridian.spec.ts`, `mutations-modules-natifs.sh` (3 sabotages), test amont adapté, `patch-survival.sh` |
| `application-development.resolver.ts` (5 mutations de développement), `application-registration.resolver.ts` (`completeAppTarballUpload`, `uploadAppTarball`) + `veridian-coupures/veridian-app-editor.guard.ts`, `is-app-editor-request-allowed-by-veridian.util.ts` | déposer du code d'app (tarball, synchronisation) est réservé aux clés listées dans `VERIDIAN_APP_EDITOR_API_KEY_IDS` (jeton d'éditeur au coffre) ; sessions, emprunt, OAuth, jetons d'app et autres clés refusés ; variable vide : personne | dans l'espace éditeur, toute clé Admin d'agent pouvait publier du code exécuté par le serveur (30/11/2026, chasse RCE) | `editeur-apps.veridian.spec.ts` (câblage lu dans les sources), `mutations-editeur-apps.sh` (5 sabotages), `patch-survival.sh` |
| `pages/settings/billing/SettingsBilling.tsx` (`twenty-front`) | sans facturation, renvoi vers Paramètres > Général | la page rendait un écran blanc (0 caractère lu, 29/11/2026) | `patch-survival.sh`, parcours |
| `application-install.service.ts` (`installApplication`) + `veridian-coupures/is-application-install-allowed-by-veridian.util.ts` | une app publiée (tarball, npm) ne s'installe ou ne se met à jour que pour un couple (espace, app) de `VERIDIAN_APP_INSTALL_ALLOW` ; variable absente ou vide : tout refusé (`FORBIDDEN`), avant tout verrou ou écriture ; LOCAL et OAUTH_ONLY passent, ils n'installent rien. Un seul goulot : résolveurs, job, upgrade, commande, pré-installées | `installApplication` ne vérifie pas le propriétaire : tout espace qui connaissait l'identifiant d'une app privée de veridian-4 l'installait (VER-173, ex-ROB-238, 22/11/2026 ; vu en staging : Téléphonie installée sur un autre espace). Impossible en plugin : l'installation passe avant tout code d'app | `installation-app-autorisee.veridian.spec.ts` (le service lui-même), `patch-survival.sh` |
| `veridian-coupures/is-application-install-allowed-by-veridian.util.ts`, `is-logic-function-allowed-by-veridian.util.ts`, `logic-function-executor.service.ts` et `veridian-delegation.controller.ts` (l'espace passé à la garde), `veridian-hub-sso.service.ts` (`installBaseApps`) | apps de base (26/11/2026, Liaisons) : `VERIDIAN_BASE_APPS = <espace éditeur>:<app>` s'installe et s'exécute en tout espace, l'enregistrement publié devant appartenir à l'espace éditeur ; posée par le job natif à la création d'un espace par le Hub ; `VERIDIAN_BASE_APPS_EXCLUDE` garde fermés les espaces clients existants | parente, 26/11 : « Envoyer au CRM » vers un espace neuf rendait `403 app_not_available` (Liaisons absente) | `apps-de-base.veridian.spec.ts`, `mutations-apps-de-base.sh`, `preuve-apps-de-base.py` (vue échouer en prod) |
| `apply-credentialed-cors.util.ts` (repli), `unhandled-exception.filter.ts`, Yoga `cors: false` (`graphql-config.service.ts`, `metadata.module-factory.ts`, `admin-panel.module-factory.ts`) + `veridian-coupures/is-veridian-strict-cors.util.ts` | `VERIDIAN_CORS_STRICT=true` : une origine hors liste ne reçoit plus `Access-Control-Allow-Origin: *` ; l'origine du CRM reste reflétée avec ses cookies | chasse transverse, 26/11/2026 : `*` avec credentials sur `/`, `/graphql`, `/rest/*`, et Yoga reflétait toute origine avec credentials sur une requête simple ; aucune origine Veridian ne l'utilise (front sur l'hôte de son espace, journaux sur 7 jours) | `cors-strict.veridian.spec.ts`, `patch-survival.sh`, `preuve-cors.py` (vue échouer en prod) |
| `frontend/frontend.service.ts` (appel `applyVeridianCsp`), `twenty-front/vite.config.ts` (plugin `veridian-csp.vite-plugin.ts`), `veridian-hub-sso` page de connexion + `core-modules/veridian-csp/` (neuf, route `POST /api/csp`) | `VERIDIAN_CSP=report|enforce` : CSP du front sans `'unsafe-inline'` dans script-src, empreintes des scripts inline de la page (calculées au rendu) et du bac à sable des composants front (iframe srcdoc, écrites au build dans `veridian-csp.json`), worker et modules en `blob:` ; enforce sans `veridian-csp.json` retombe en Report-Only ; violations journalisées `csp_violation` sans query, hôte ni extrait ; page de connexion du Hub : `default-src 'none'` ; zod `jitless` (script classique `veridian-zod-config` de la marque `deploy/marque/packages/twenty-front/index.html`, avant tout module, empreinté au rendu ; et `twenty-front-component-renderer/src/remote/worker/veridianZodJitless.ts` en tête du worker des composants front) : sinon zod sonde `new Function` à chaque page | VER-265 (modèle `securite/CSP-MODELE.md`, 26/11/2026) | `csp.veridian.spec.ts` (vu échouer avec `'unsafe-inline'`), `contrat-connexion-automatique.veridian.spec.ts`, `patch-survival.sh` |
| `workspace.resolver.ts` (`getPublicWorkspaceDataByDomain`) + `veridian-coupures/mask-public-workspace-data.util.ts` | sans session, un espace ne livre que son nom : identifiant interne et lien signé du logo masqués | chasse transverse, 26/11/2026 : sous-domaines devinables ; les parcours qui lisaient l'identifiant sont coupés (Hub seul) | `espace-public.veridian.spec.ts`, `patch-survival.sh`, `preuve-espace-public.py` (vue échouer en prod) |
| `veridian-hub-sso/constants/suspended-workspace-handlers.constant.ts`, front `VeridianSuspendedGate` (sonde `currentUser{id}`, placé avant `MinimalMetadataGate`) | un espace suspendu ne répond plus que pour son écran : identité et définitions d'écran refusées (`WORKSPACE_SUSPENDED`), l'écran s'affiche sur ce refus | parente, 26/11/2026 : `crm_identite` restait lisible pendant une suspension, comme Mail (423) | `suspension-ecran-seul.veridian.spec.ts`, `mutations-suspension.sh`, `preuve-suspension.py` (écran) |
| mêmes gardes, catalogue d'instance (`isInstanceCatalogApplication`, `isCatalogApplicationAllowedByVeridian`, dans les deux utils ci-dessus) | une app de source TARBALL que l'administrateur d'instance a listée ou préinstallée (`isListed`, `isPreInstalled`, drapeaux natifs) s'installe et s'exécute en tout espace, sans couple ; à l'exécution l'enregistrement se lit par l'`applicationRegistrationId` de la ligne installée, TARBALL, même identifiant | un couple par espace redéployait serveur et worker à chaque client (Robert, 24/11/2026 : des apps à activer nativement). Seul `updateGlobal`, derrière `AdminPanelGuard`, pose ces drapeaux ; lister une app, c'est faire confiance au code de son propriétaire dans tous les espaces | `catalogue-instance.veridian.spec.ts`, `mutations-catalogue.sh`, `patch-survival.sh` |
| `core-modules/veridian-apps/` (neuf, branché par `veridian-hub-mcp.module.ts`) | outils MCP `list_available_apps` et `install_app` : travail d'installation natif, gardes natives et Veridian comprises, sous le rôle du membre (permission Applications) ; désinstaller reste à l'écran | Robert, 24/11/2026 : installer une app par MCP selon son rôle. Aucun fichier amont touché : le registre d'outils découvre tout `@DefineTool` | `apps-par-mcp.veridian.spec.ts`, `mutations-apps-mcp.sh` |
| `core-modules/veridian-hub-mcp/services/veridian-delegated-app.service.ts` (neuf, appelé par `veridian-hub-mcp-auth.service.ts`) | un jeton d'action valide installe, par le travail natif et sous ses gardes (VER-173, catalogue d'instance), l'app qui porte son outil ; refus nommés `app_not_available`, `app_uninstalled`, `app_installing`, `app_install_failed` ; marque `veridian.delegated_app:<uid>` par espace, une app retirée par un humain ne revient pas seule. Un sujet `integration:<tenant>` (événement relayé sans membre) n'est accepté que pour `app_reponse_humaine`, dans son espace, et agit avec un jeton de l'app de 3 min sous le seul rôle de l'app | Robert, 24/11/2026 : une intégration sans clé ni connexion | `app-deleguee.veridian.spec.ts`, `jeton-action.veridian.spec.ts`, `mutations-jeton-action.sh` |
| `core-modules/veridian-mcp-api/` (neuf, branché par `veridian-hub-mcp.module.ts`) | 3 outils MCP : `api_lire`, `api_ecrire`, `api_supprimer`, une opération GraphQL sur les fiches, jugée sur la méthode réelle du champ racine (carte native des résolveurs) puis exécutée par `DirectExecutionService` natif sous l'identité du membre ; ni clé, ni app, ni fragment, ni introspection ; liste blanche d'objets (racine et relations imbriquées), membre réduit à identifiant, nom, adresse, aucun lien de fichier, écritures en masse par identifiants (100), `deletedAt` non inscriptible | VER-253, Robert 24/11/2026 : le MCP ne fait pas moins que le CLI | `api-mcp.veridian.spec.ts`, `mutations-api-mcp.sh`, `preuve-api-mcp.py` |
| `core-modules/veridian-mcp-tools/` (neuf, branché par `veridian-hub-mcp.module.ts`) | 14 outils MCP : `apercu_espace` (chiffres de la carte CRM au tableau de bord du Hub : contacts, affaires ouvertes, tâches du jour ; un calcul en échec se retire, jamais 0), `search_records`, `get_my_permissions`, `get_record_email_threads`, `get_record_calendar_events`, `list_connected_accounts`, `get_sync_status`, `find_duplicate_records`, `get_workspace_settings`, `list_api_keys`, `get_record_sharing` (lecture) ; `restore_records`, `retry_channel_sync`, `run_workflow` (écriture). `search_records` écarte les objets que l’appelant ne peut pas lire (la recherche native tombe sur le premier objet interdit, l’écran les exclut lui-même). Chacun appelle le service du résolveur avec le contexte de l'appelant, sous la politique du résolveur (constante native importée quand elle est exportée, sinon copie littérale comparée à la source du résolveur par la spec) ; les services natifs sont pris par `ModuleRef` (leurs modules n'exportent rien), aucun module amont touché | Robert, 24/11/2026 : le MCP offre les endpoints d'un espace, scopé sur le rôle de l'utilisateur | `outils-mcp.veridian.spec.ts`, `mutations-outils-mcp.sh` |
| `api/mcp/utils/get-mcp-registry-tool-annotations.util.ts` (`findVeridianMcpToolAnnotations`) | l'amont rend « écriture non destructive » à tout outil hors CRUD, lectures comprises ; nos outils de lecture (et `list_available_apps`), plus une liste fermée de 17 outils natifs hors CRUD dont `execute` ne fait que lire (`list_roles`, `get_views`... vérifiés un à un ; `list_webhooks`, code source et règles de validation Enterprise exclus), sortent `readOnlyHint: true`, `run_workflow` `destructiveHint: true`, les autres gardent la valeur amont | un client MCP et le Hub (`exigeAutorisation`) lisent ces drapeaux pour décider de demander ou non | `outils-mcp.veridian.spec.ts`, `get-mcp-registry-tool-annotations.util.spec.ts` (amont, cas d'écriture `get_view_fields` remplacé par `update_view_fields`), `patch-survival.sh` |
| `application-registration.service.ts` (`findManyCatalogCards`), `application-tarball.service.ts` (`isListed` à la republication) | l'onglet Disponibles montre les seules apps TARBALL listées, npm jamais ; republier garde le drapeau posé par l'administrateur, une app neuve n'est jamais listée | l'amont ne liste que npm : nos apps n'y paraissaient pas, et une synchronisation npm y mettrait celles de tiers ; il déliste à chaque dépôt, ce qui couperait les fonctions de l'app chez tous les clients et ferait refuser leurs mises à jour | `catalogue-instance.veridian.spec.ts`, `mutations-catalogue.sh`, `patch-survival.sh` |
| `build-ai-telemetry.util.ts` (en-tête de contexte) + `sdk-provider-factory.service.ts` (`withVeridianIdentity`) + `veridian-ia/` (`identite-ia.util.ts`, `identite-ia.middleware.ts`, `IdentiteIaService`) | les 5 appels au modèle (boucle d'agent, tour structuré, titre, génération, réparation d'outil) portent un contexte interne (espace, membre, fil) ; un middleware de chaque modèle le retire toujours et, pour le seul fournisseur `VERIDIAN_IA_FOURNISSEUR` (« veridian »), pose `x-veridian-ia-identite` : HS256 { workspace_id, hub_user_id, fil, exp 60 s, jti } signé par `VERIDIAN_IA_IDENTITE_SECRET` (clé dédiée, Variable Nomad) ; vérificateur de référence pour le Hub | Twenty n'appelle un fournisseur qu'avec la clé statique de l'instance : sans identité, le Hub ne peut pas router vers le moteur de chaque utilisateur (VER-203, 23/11/2026). Générique : à proposer à l'amont (VER-229) | `identite-ia.veridian.spec.ts` (4 refus, câblage réel generateText), `mutations-identite-ia.sh` (8 sabotages), `patch-survival.sh` (IA seulement derrière « veridian ») |
| `dpa/services/dpa.service.ts` (`isSelfHosted`) ; front `SettingsRoutes.tsx` (routes `LegalDpa`, `LegalDpaNew` retirées) | la signature du contrat de données de Twenty est refusée, ses deux écrans sortent de l'interface | l'hébergeur est Veridian, un contrat au nom de Twenty serait faux | `contrat-donnees.veridian.spec.ts`, `patch-survival.sh`, `interface-sans-commerce.sh` |
| `impersonation/services/impersonation-authorization.service.ts` ; front `SettingsWorkspaceMember.tsx`, `useSettingsRolePermissionFlagConfig.ts` | emprunter l'identité d'un collègue dans un même espace est refusé à tous, quel que soit le rôle ; bouton et droit sortis de l'interface | le rôle Admin le recevait par défaut ; le dépannage passe par l'emprunt du Hub (parente, 01/01/2027) | `emprunt-dans-l-espace.veridian.spec.ts`, `mutations-emprunt-borne.sh`, `patch-survival.sh` |
| `database/typeorm/postgres-advisory-lock.service.ts`, `workspace/services/workspace.service.ts`, `workspace-migration-runner.service.ts` et `deferred-workspace-migration-action-runner.service.ts`, tâches d'installation, de mise à niveau et de retrait d'app ; `veridian-suppression/` | supprimer un espace et écrire sa structure prennent le même verrou PostgreSQL (partagé pour les migrations, exclusif pour la suppression) ; une migration en cours s'efface en 0,5 s quand une suppression attend, et les tâches d'un espace supprimé s'arrêtent sans échec | interblocage 40P01 et 500 au Hub quand un espace se supprimait pendant l'installation de ses apps (02/01/2027) | `suppression-pendant-installation.veridian.spec.ts`, `mutations-suppression-espace.sh`, `preuve-suppression-installation.py` |
| `common-destroy-many-query-runner.service.ts`, `common-destroy-one-query-runner.service.ts`, `trash-cleanup/`, contexte d'authentification, `mcp-core.controller.ts` ; `veridian-corbeille/` | une fiche détruite par un programme (clé d'API, client OAuth, jeton du Hub, MCP) va en corbeille ; la corbeille garde 30 jours au moins ; une personne devant son écran efface pour de bon | rien de ce qu'une IA efface n'est perdu avant 30 jours (parente, 02/01/2027) | `corbeille-trente-jours.veridian.spec.ts`, `mutations-corbeille.sh`, `preuve-corbeille.py` |
| `workspace-migration-runner.service.ts` ; `veridian-corbeille/utils/keep-deleted-structure.util.ts` | avant de supprimer un objet, un champ, une vue, une automatisation ou une app, copie dans la table `_veridianCorbeille` de l'espace : définitions et dépendances (mêmes cascades que PostgreSQL), fiches d'un objet, valeurs d'un champ ; même transaction que la suppression ; aucune purge ; `GET/POST api/veridian/workspaces/:id/corbeille…` liste et rend un geste entier, à l'identique ; une app désinstallée se réinstalle d'abord (son code est effacé), puis ses fiches reviennent | rien n'est perdu quand une IA supprime une structure (parente, 02/01/2027) | `copie-structure.veridian.spec.ts`, `mutations-copie-structure.sh`, `mutations-restauration-structure.sh` (PostgreSQL embarqué), `preuve-copie-structure.py`, `preuve-restauration-structure.py` |
| `common-merge-many-query-runner.service.ts` | une fusion garde, dans la même transaction, les fiches absorbées, l'état d'avant de la gagnante et les liens déplacés ; `corbeille:restaurer` la défait sans toucher aux retouches faites depuis | une fusion effaçait pour de bon (parente, 02/01/2027) | `mutations-restauration-structure.sh`, `preuve-restauration-structure.py` |
| front `getTwentyWebsiteUrl.ts`, `FooterNote.tsx`, `SettingsCommunity.tsx`, `useNavigationMenuItemAddOptions.tsx`, `SettingsRoutes.tsx` (route `Partner` retirée) ; serveur `build-mcp-server-card.util.ts`, `base-schema.util.ts` | conditions et confidentialité de Veridian au pied de la connexion ; ni réseaux, ni partenaires, ni contact de Twenty ; fiche MCP et OpenAPI à notre nom, licence AGPL citée | Twenty parlait en son nom à nos clients | `interface-sans-commerce.sh`, specs |
| `getting-started/services/getting-started.service.ts` | étape INVITE_TEAM filtrée | pas d'invitation interne | `patch-survival.sh` |
| `twenty-server/package.json`, `yarn.lock` | `@modelcontextprotocol/sdk` 1.32.0 (amont 1.30.0) | 4 HIGH corrigées, à retirer dès que l'amont suit | trivy sur l'image |
| `utils/i18n/dynamicActivate.ts` + `veridian-brand/replaceBrandInMessages.ts` (`twenty-front`) | « Twenty » devient « Veridian CRM » au chargement du catalogue, toutes langues, `.po` intacts | `.github/TRADEMARK.md` : un fork exploité porte son nom | `marque.veridian.spec.ts`, parcours |
| `activities/files/components/DocumentViewer.tsx` + `veridian-audio/` (`twenty-front`) | un fichier audio (ogg, opus, mp3, m4a, wav) se lit dans l'aperçu au lieu de « non prévisualisable » | les enregistrements d'appels sont servis en `attachment` : un clic les téléchargeait au lieu de les jouer | `patch-survival.sh` |
| `modules/timeline/services/timeline-activity.service.ts` + `veridian-historique/effacer-copies-historique.util.ts` | un champ sorti de l'historique (`isAuditLogged: false`), vidé, ou une fiche supprimée : ses copies quittent aussi l'historique de cette fiche, l'événement reste | natif : l'ancien texte d'un appel y survivait à l'effacement, même fiche détruite (RGPD, 28/12/2026). L'app Téléphonie 0.4.2 sort le son et le texte de l'historique. À proposer à l'amont | `effacer-copies-historique.veridian.spec.ts`, `mutations-historique.sh` (13 sabotages) |
| `is-excluded-group-email-message.util.ts`, `messaging-delete-group-email-messages.service.ts` (+ une adresse dans `filter-emails.util.spec.ts`) + `veridian-mail-tri/expediteur-automatique.util.ts` ; texte du réglage par `replaceBrandInMessages.ts` | contact@, info@, hello@, support@, service@, help@ et team@ entrent dans le CRM ; les adresses de machine et les envois en masse restent écartés ; la création automatique de contacts garde la liste native | chez une petite entreprise française, contact@ est le client : ses réponses n'arrivaient jamais (28/12/2026) | `expediteur-automatique.veridian.spec.ts`, `mutations-gmail-hub.sh` (47 à 50) |
| `file/files-field/files-field.module.ts` + `veridian-historique/fichiers-retires.listener.ts` | un fichier retiré d'un champ sorti de l'historique est détruit du stockage | natif : détruit seulement avec sa fiche, le son « effacé » restait stocké (RGPD, 28/12/2026). À proposer à l'amont | `fichiers-retires.veridian.spec.ts`, `mutations-historique.sh` |
| `timeline-activities/utils/getTimelineActivityAuthorFullName.ts` + `veridian-brand/getVeridianSystemAuthorFullName.ts` (`twenty-front`) | auteur d'une activité sans membre : « Veridian CRM » au lieu du littéral « Twenty », aucun pour les lignes d'appel et de SMS de l'app Téléphonie | littéral hors catalogue, la marque fuyait sur chaque ligne système ; « Appel Entrant · 3 min » se lit seul | `patch-survival.sh`, test amont adapté |
| `deploy/marque/` (calque posé au build par `scripts/ci/poser-marque.sh`, refait par `scripts/ci/marque.sh` ; `index.html`, `manifest.json` et les images de l'amont restent intacts), `title-utils.ts` (`twenty-front`) | nom et icône du Hub, images à nom identique, images sociales distantes retirées | idem, et plus d'appel à raw.githubusercontent.com | `patch-survival.sh`, parcours |
| `SettingsNavigationDrawerContent.tsx` (`twenty-front`) | mention « Basé sur Twenty, AGPL » et lien vers le code | AGPL | `patch-survival.sh`, parcours |
| `build-is-permission-flag-granted.util.ts`, `is-permission-flag-granted-to-flat-role.util.ts` + `veridian-ai/` | drapeau `AI` refusé à tout rôle si `VERIDIAN_AI_DISABLED=true` | aucun fournisseur IA (Robert) : chat, agents, compétences, actions IA disparaissent et sont refusés côté serveur, MCP reste | `ia-coupee.veridian.spec.ts`, `patch-survival.sh`, parcours |
| `getSettingsAiTabs.ts`, `SettingsAI.tsx`, `SidePanelWorkflowSelectAction.tsx`, `buildMcpSetupCategories.tsx` (`twenty-front`) | sans le drapeau `AI` : onglet MCP seul, pas de section IA ni Agents dans les workflows ; carte ChatGPT pointée sur les connecteurs de ChatGPT (URL MCP de l'espace) au lieu de l'app du cloud Twenty | pas de menu mort ; la carte d'origine ouvrait l'app ChatGPT du cloud Twenty | `patch-survival.sh`, parcours |
| `filterAndSortNavigationMenuItems.ts`, `useNavigationMenuItemsByFolder.ts`, `useIsLogConsoleAllowed.ts`, `SidePanelWorkflowSelectAction.tsx` (`twenty-front`) | Campaigns et Listes retirés du menu (et leur dossier vidé), console Logs sans ClickHouse masquée, action Code absente | pas de menu mort : envoi de Twenty sur `LOG` (Notifuse fait foi), logs dans ClickHouse que nous n'avons pas, code client jamais exécuté | `patch-survival.sh`, parcours |
| `workflow-version-step-operations.workspace-service.ts` + `veridian-coupures/` | étapes Code, fonction et IA refusées à la création quand elles ne peuvent pas s'exécuter | pas d'exécution de code client en multi-client (parente, 08/11/2026) | `actions-coupees.veridian.spec.ts`, `patch-survival.sh` |
| `.github/workflows/` | workflows amont supprimés, un seul `veridian-crm-ci.yaml` | loi 7, aucun runner hébergé | à revérifier à chaque sync |
| `api/graphql/metadata.module-factory.ts` | plugin `useJournalOperationsLentes('metadata')` en tête de liste (`core-modules/veridian-observabilite/`, neuf) | 23/12/2026 : une requête /metadata de 44 s au premier passage d'un espace, sans aucune trace ; toute opération de plus de `VERIDIAN_GRAPHQL_LENT_MS` (5000) se nomme : opération, champs racine, durée totale et part du résolveur, espace | `journal-operations-lentes.veridian.spec.ts` (lit aussi le branchement) |

## Code neuf

`cli/` (15/12/2026, Robert : « bien distinguer le CLI admin Veridian du CLI des clients ») : `twenty_admin.py`, un seul code pour
`twenty-admin` (opérateur) et `veridian-crm` (client, sa clé API seule, refuse l'administration avant tout appel), registre
`COMMANDES` ; `appliquer` (espace as code, `docs/ESPACE-AS-CODE.md`). Garde `scripts/ci/api-reference.py` (pre-push et CI) :
chaque route des contrôleurs a sa commande ou une exemption motivée, `docs/API.md` généré ; sabotages `test_api_reference.py`.
Hors du serveur, aucun fichier amont touché.

`packages/twenty-apps/veridian/telephonie/` (10/11/2026) : app Twenty (SDK natif, aucun patch, aucune fonction serveur) qui ajoute les objets `appel` et `textMessage` reliés à Person, et deux types d'activité `linked` ancrés à la date de l'appel ou du message, donc visibles dans la timeline de la personne, plus des onglets Appels et SMS sur sa fiche ; l'audio vit dans le champ FILES. Ingestion manuelle et idempotente `ingestion/crm_telephonie.py` (Pixel, enregistrements JemRec, sauvegarde S10e). Mode d'emploi et pièges : son `README.md`. 🔴 `twenty app uninstall` supprime les objets et leurs données.

`packages/twenty-apps/veridian/google-meet/` (16/11/2026) : app Twenty (SDK natif, aucun patch, aucune fonction serveur) « Créer un Meet » sur Personne, Société et Dossier, puis import du compte rendu Meet (participants, durée, enregistrement, transcription) en note et Call Recording. OAuth Google tenu par Twenty (fournisseurs USER et WORKSPACE), appels Google faits par le front component. Mode d'emploi et pièges : son `README.md`.

`core-modules/veridian-hub-sso/`, le Hub seule source d'identité (décision Robert, 06/11/2026) :

Signature des routes du Hub (§6.1, 26/11/2026) : v1 `ts.corps` ou v2 (`X-Veridian-Sig-Version: 2`, `ts`, méthode, chemin, requête, empreinte du corps, comme le Hub `lib/hmac/signature-hub.ts` et Notifuse) ; toute signature ne sert qu'une fois (Redis, 10 min) ; `VERIDIAN_HMAC_REQUIRE_V2=true` refuse la v1 quand le Hub signe le CRM en v2. Preuves : `signature-usage-unique.veridian.spec.ts`, `mutations-signature-unique.sh`, `preuve-rejeu-signature.py`.

| Route | Rôle | Contrat |
|---|---|---|
| `POST /api/sso/issue-magic-link`, `GET /auth/token?t=` | rebond ; `hub_user_id` d'abord, email pour rattacher un compte sans lien | §6bis.8 |
| `POST /api/tenants/provision`, `DELETE /api/tenants/:id` | crée utilisateur et workspace ; supprime le workspace et ses données (signature `${ts}.`) | §5.1, §5 |
| toute route signée qui vise une personne | `hub_user_id` seul (400 `invalid_payload` sinon) ; l'adresse n'est qu'informative : jamais un compte choisi par elle, un compte sans lien ne se relie que si `email_proven` ; `remove-member` d'un inconnu : `removed: false` ; `users/sync` vers une adresse prise : 409 `email_conflict`, rien d'écrit ; propriétaire noté `ownerHubUserId` (409 `owner_mismatch`), anciens `ownerEmail` convertis UNE fois au démarrage ; `by-email` lit `hub_user_id` d'abord | §5.19.7 |
| `POST /api/tenants/:id/sync-member`, `POST /api/veridian/workspaces/:id/attach-member` | ajoute un membre | §5.18.3, §5.22.2 |
| `POST /api/tenants/:id/remove-member` | retire un membre, données conservées : appartenance et fiche `workspaceMember` en suppression douce (une fiche seule ferme l'espace à tous), rejoué il répare, `attach-member` restaure la fiche (VER-203) | §5.19.2, §5.20 |
| `POST /api/hub/users/sync`, `GET /api/hub/users` | copie nom, email et suppression ; liste pour l'audit | §3.8 |
| `POST /api/hub/members/role` et `organisations` de `issue-magic-link` | rôle porté par le Hub : owner ou admin = Admin natif, member = rôle par défaut ; version monotone par (espace, membre), jamais d'appartenance créée, de rôle sur mesure rétrogradé ni de dernier Admin retiré ; `by-email` rend `hub_role`, `native_admin`, `role_carried` ; dès le premier rôle posé, `user-role.service.ts` (amont, `assignRoleToWorkspaceMember`, seul chemin humain : écran et outil MCP) refuse tout changement de rôle, jusqu'à `carried: false` | §5.22 |
| `POST` et `GET /api/hub/workspace-admins` | administrateur de plateforme (VER-263) : rôle Admin natif à un membre existant, jamais au propriétaire (409 `is_owner`), rien n'est créé (404) ; retrait par le client constaté et gardé (`veridian.platform_admin`), 409 `admin_withdrawn` jusqu'à `reinstate`, refusé aussi à la poussée §5.22 ; `revoke` ne reprend que ce que le Hub a donné ; `mutations-admin-plateforme.sh` | §5.23 |
| `POST`/`GET /api/hub/organisations/sync` | document d'organisation (VER-252) : nom choisi (`marque.nom_affiche` seul), logo servi par le Hub seul (422 sinon), membres additifs ; version monotone par espace (`veridian.hub_organisation`), avancée en dernier (502 si un membre ou le logo manque) ; jamais de retrait, de rôle changé ni d'espace créé ; un retiré ne revient que par une adhésion postérieure ; palette ignorée | §5.19.6 |
| `POST /api/tenants/:id/remove-member` (réponse) | `active_api_keys` et `api_keys_url` : aucune clé n'est coupée au retrait | §5.19.2 |
| `GET /api/users/by-email` | workspaces d'une adresse : sous-domaine, plan, source, `trial_status`, `trial_ends_at` (accès agent, reconcile) | §5.12 |
| `POST /api/tenants/update-plan` | plan posé par le Hub (`free`, `pro`, `business`, `enterprise`), stocké sans effet, avec `trial_status` et `trial_ends_at` ; idempotent, plan offert immunisé (409) | CONTRAT-BILLING §3 |
| `app.module.ts` (routage) : `VeridianHubMcpModule` importé, `VeridianHubRestAuthMiddleware` posé avant les lecteurs de jeton sur `/rest/*` et `/graphql` | le jeton d'app du Hub (aud `crm` ou `twenty`, `VERIDIAN_HUB_APP_AUDIENCES`) ouvre REST et GraphQL comme il ouvre le MCP : traduit en jeton Twenty du membre, espace de l'hôte ou 403 `not_a_member` (`veridian-hub-mcp/`, aucun autre fichier amont) ; jeton d'action (`act`) réservé au MCP, jeton de service (`veridian_sujet service`) refusé sur REST et MCP (403) ; le reste de la porte vit dans `veridian-hub-mcp/` | sans ces deux lignes, REST ne lit que ses jetons HS256 et refuse le jeton du Hub | `hub-rest-auth.veridian.spec.ts`, `mutations-jeton-app.sh` (13/12/2026) |
| `POST /mcp` avec le JWT du Hub | porte MCP unique du Hub : ES256 vérifié par le JWKS du Hub (cache 1 h), `iss`, `aud`, `exp` ; utilisateur par `hub_user_id`, inconnu = 401 `hub_user_unknown` sans création ; sans `tenant_id`, l'espace par défaut (sauf `apercu_espace` : 403 `tenant_required` ; plusieurs organisations : écriture refusée en 403 `tenant_required` avec leur liste, lecture qui nomme l'organisation lue dans `_meta`, par `nameReadOrganisation` au contrôleur MCP), avec : cet espace ou 403 `tenant_not_linked` / `tenant_forbidden`, jamais un autre ; `search_help_center` hors MCP (liste, appels et préchargement) tant que `HELP_CENTER_SEARCH_ENABLED` n'est pas vrai, par `VeridianHelpCenterGate` (`veridian-hub-mcp/`, aucun fichier amont) ; échangé contre le jeton d'accès Twenty de l'utilisateur, outils et droits natifs (`veridian-hub-mcp/`, `VERIDIAN_HUB_MCP_ISSUER` et `_AUDIENCE`, coupé sans elles) | CONTRAT-MCP |
| `POST /mcp` avec un jeton du Hub portant `act` | jeton d'action d'une app (INTEGRATIONS-NATIVES §2.3) : jamais un jeton complet, une paire (app, portées) et un seul outil, `jti` à usage unique, 120 s au plus, `tenant_id` exigé ; l'origine `_veridian` est posée par le serveur et retirée de toute autre requête (VER-246) | CONTRAT-MCP §3 |
| `GET /welcome` | rebond `auto=1` une seule fois ; après déconnexion, en iframe ou après un essai : page « Continuer » sans `auto` | §6bis.8.0 |

`HubOnlyIdentityGuard` refuse inscription, connexion par mot de passe, invitations, changement d'email ou de
nom, suppression de compte, de membre ou de workspace sur les résolveurs Nest, et `updateWorkspace` s'il rouvre ce que le provisioning ferme (`editableProfileFields` limité à la photo, `isPasswordAuthEnabled`, lien d'invitation). La 2FA vit au Hub (parente, 07/11/2026), sauf pour les administrateurs d'instance (Robert, 27/11/2026 : l'emprunt natif entre espaces exige leur 2FA native vérifiée) : leurs mutations 2FA passent, celles des autres sont refusées, la connexion par code sert un compte déjà doté d'une 2FA ; `isTwoFactorAuthenticationEnforced` aussi. `WorkspaceMemberIdentityPreQueryHook` ferme le renommage sur les API générées, et le repointage d'une fiche vers un autre compte (`userId`, un admin enfermait un membre dehors). Aucun chemin n'ajoute un humain sans le Hub : `scripts/ci/preuve-porte-membres.py` (VER-245). Le lien porte un login token Twenty : 15 min, à usage unique, consommé par `/verify`. Liens Hub dans
`core.keyValuePair`, aucune table neuve. Variables : `HUB_API_SECRET`, `HUB_API_SECRET_NEXT`, `HUB_URL`,
`HUB_SERVER_ADMIN_HUB_USER_IDS` (administrateurs d'instance, par identité du Hub ; illisible : personne n'est promu ni déchu). Sans secret, les routes répondent 503.

Hors du lot, arbitré par le Hub le 06/11/2026 : `suspend`, `resume`, `health`, et toute clé API au provisioning (§3.8 : les clés machine restent locales).

## Coupé par variable d'environnement (job Nomad, aucun patch)

| Canal mesuré | Variable |
|---|---|
| twenty-telemetry.com, au signup | `TELEMETRY_ENABLED=false` |
| registry.npmjs.org et unpkg.com, au démarrage | `MARKETPLACE_CATALOG_SYNC_CRON_ENABLED=false` |
| connexion par mot de passe | `AUTH_PASSWORD_ENABLED=false` |
| IA (avec le patch ci-dessus) | `VERIDIAN_AI_DISABLED=true` en prod ; allumée seulement derrière le seul fournisseur « veridian » avec identité signée (`patch-survival.sh`) |
| réglages modifiables depuis l'interface (le job fait seul foi) | `IS_CONFIG_VARIABLES_IN_DB_ENABLED=false` |
| connexion Google NATIVE (lecture Gmail, agenda), hors prod : le client Google n'a que l'adresse de retour de prod. En prod elle est ALLUMÉE depuis le 28/12/2026 (Robert), voir VER-296 | `MESSAGING_PROVIDER_GMAIL_ENABLED` et `CALENDAR_PROVIDER_GOOGLE_ENABLED` : `false` dans `valeurs.yaml`, `true` dans `valeurs-prod.yaml` (serveurs et worker). `AUTH_GOOGLE_ENABLED=false` partout : on entre par le Hub |

## Inerts sans configuration, laissés tels quels

Sentry (`SENTRY_DSN`), support (`SUPPORT_DRIVER`), PeopleDataLabs (`PEOPLE_DATA_LABS_API_KEY`),
clé Enterprise (`ENTERPRISE_KEY`), fournisseurs IA (clés). models.dev : lecture d'un catalogue public,
uniquement depuis le panneau d'administration IA.

## Retiré ou reporté lors du retour à v2.56.1

Le code reste dans le premier parent du commit de bascule (`git log --first-parent`).

| Ancien module | Décision | Raison mesurée |
|---|---|---|
| `veridian-sso` (OIDC, SAML) | retiré | tables absentes de la base archivée, 0 fournisseur, remplacé par le rebond |
| `veridian-audit-log` | retiré | table absente de la base archivée |
| décorateur `isUIReadOnly`, `prefill-workflows` | retiré | contournement 2.13, cosmétique |
| `veridian-record-open`, `veridian-prospection-filters`, `veridian-prospect-card` | reporté | liés aux champs du workspace Veridian archivé, décision de migration à prendre |
| `veridian-tunnel-timeline`, filtre de bruit du pont | reporté | l'émetteur n'écrit plus |
| `veridian-custom-domain`, logo des emails | reporté | sans usage mesuré ; rebrand à trancher avant toute prod |

## Sync amont

1. `git merge <tag>` ; conflits attendus limités au tableau ci-dessus.
2. Supprimer les workflows amont réapparus dans `.github/workflows/`.
3. Bumper `FORK_MARKER` dans `check-ee-integrity.sh`, puis le lancer.
4. `scripts/ci/patch-survival.sh`.
5. `scripts/ci/capture-sortante.sh <conteneur crm-postgres> <secondes>` sur le nœud du staging, pendant
   `scripts/ci/parcours-staging.py` : tout nouveau canal, nom ou IP directe, sort en code 1.

## Mesures du 07/11/2026 (image `staging-eb11192`)

Image officielle sans coupure : registry.npmjs.org, unpkg.com, twenty-telemetry.com, twenty-icons.com au
démarrage et à l'inscription ; dans le navigateur, twenty-icons.com et tradingview. Notre image : silence sur
démarrage complet et parcours, témoin vu, navigateur sans hôte tiers. Épreuves vues échouer : limite remise
à 5, fichier Enterprise modifié, envoi par nom, envoi par IP directe.

**Pool PostgreSQL (09/11/2026)** : `veridian-pg/pg-pool-resilience.util.ts`, étalé dans `core.datasource.ts` et `workspace-query-executor.service.ts` : connexion bornée (`PG_POOL_CONNECTION_TIMEOUT_MS`, 10 s), keepalive TCP, durée de vie maximale (`PG_POOL_MAX_LIFETIME_S`, 30 min). Pendant une bascule pg-saas, l'entrée TCP accepte sans qu'aucun primaire réponde : sans borne, `pool.connect()` attendait sans fin (pages à 180 s). Spec sur un socket muet, vue échouer sans la borne. `GET /healthz/base` (`veridian-pg/controllers/`) : `SELECT 1` sur le pool cœur, 503 au-delà de 2 s ; check Nomad `base` sans `check_restart` (la vivacité reste `/healthz`), tags Traefik inchangés (canari).

**Brancher mon IA (Robert, 09/11/2026)** : `GET /veridian/ia/liens` (`veridian-ia/`) lit côté serveur `HUB_URL/api/mcp/liens-installation` (3 s, cache 5 min, gardé 1 h si le Hub tombe), ne garde que les liens aux préfixes attendus, sinon `disponible: false`. Front `modules/veridian-ia/` : page `Paramètres > Connect your AI` (`SettingsPath.VeridianIa`, ouverte à tout membre), entrée de barre latérale et section en tête de la page MCP, masquées tant que les liens manquent (aucun bouton mort). Patchs amont : une valeur d'énumération, une route, un élément de réglages, une ligne dans la barre latérale et dans `SettingsMcpSetup`.

**Retrait d'un membre : ce qu'il tient ouvert (CONTRAT-HUB §5.19.2, 25/11/2026)** : `veridian-hub-sso/services/veridian-hub-member-access.service.ts`. Avant le 200 de `remove-member` (et de `users/sync` `deleted`), dans cet espace seulement : cache `userWorkspaceEntity` vidé dans tous les processus (`utils/settle-core-entity-cache.util.ts`, partagé avec la suspension), sessions et jetons de rafraîchissement révoqués, flux en direct détruits. Réponse en 2 s environ. Une ligne dans l'amont : `subscriptions.module.ts` exporte `EventStreamService`. Épreuves : `retrait-acces.veridian.spec.ts`, `mutations-retrait-acces.sh`, `scripts/ci/preuve-retrait-session.py`.

**Le CRM agit dans une autre app (CONTRAT-HUB §5.19.5, 25/11/2026)** : `veridian-delegation/`, aucun patch amont. Au rebond, `issue-magic-link` garde les poignées `delegations` du Hub, chiffrées (`SecretEncryptionService`, liées à l'espace) par personne et par espace dans `core.keyValuePair`. `POST /apps/veridian/actions/<cible>/<action>` et `/state` : jeton de nos apps seules, chacune sur ses cibles (`DELEGATING_APPS` : Liaisons, Formation ; app du catalogue ou couple listé), tenant une personne, jamais clé API, agent ni session d'emprunt ; registre fermé (`delegated-targets.constant.ts` : Mail, Prospection, Academy ; une portée par action ; rien ne supprime ; seule `sequences.inscrire` fait partir du courrier, par les règles de la séquence, sous sa portée à elle). Un jeton du Hub de 120 s par clic, jamais au navigateur, jamais hors `https://*.veridian.site`, jamais pour une autre organisation. Pourquoi dans le fork : le secret de l'instance signe la demande au Hub, une app d'espace ne peut pas le porter.

**Retrait d'un espace (CONTRAT-HUB §5.8.7, 02/01/2027)** : `veridian-retrait/`, routes `DELETE api/tenants/:tenantId` et `POST api/tenants/:tenantId/restore`. Corps vide ou `effacement: immediat` : effacé tout de suite. `effacement: differe` : suspendu, masqué (le lien du tenant est renommé), rendu dans son état d'avant par `restore` ; `purge_eligible_at` dit quand un effacement pourrait être décidé, aucune tâche ne l'exécute. Preuves : `mutations-retrait-differe.sh`, `preuve-retrait-differe.py`.

**Suspension d'un espace (CONTRAT-HUB §5.4, 25/11/2026)** : `veridian-hub-sso/services/veridian-hub-suspension.service.ts`, routes `POST api/tenants/suspend` et `resume` (idempotentes ; 404 inconnu, 409 espace pas encore actif, 410 espace supprimé). Statut natif SUSPENDED : /graphql, REST, MCP et les crons (espaces ACTIVE) se ferment d'eux-mêmes. **Jamais d'effacement** : le cron natif `CleanSuspendedWorkspacesJob` (mesuré vivant en prod, chaque heure) avertit à 7 j, efface à 14 j, détruit à 21 j ; deux coupures, `suspendedAt` laissé à NULL (date et raison sur le lien tenant) et `SUSPENSION_NEVER_ERASES` dans `cleaner.workspace-service.ts` ; la destruction d'un espace déjà supprimé par le Hub reste. **File de tâches** : `message-queue.explorer.ts` appelle `postponeSuspendedWorkspaceJob` avant tout job (une porte pour toutes les files : webhooks, workflows, fonctions, imports) ; le job d'un espace suspendu est remis en file à 5 min, rien n'est perdu ; seule la révocation des abonnements Google et Microsoft passe. **Sessions** : `renew-token.service.ts` refuse le rafraîchissement (60 j) avant de le consommer ; `ClosedWhenSuspendedGuard` (second `APP_GUARD`, la garde native reste celle de l'amont) ferme en plus les gestionnaires `@AllowSuspendedWorkspace` de l'amont qui servent données ou écritures (`suspended-workspace-handlers.constant.ts`, une spec réflexive exige que chacun soit classé). Rebond : `issue-magic-link` 423 si l'espace demandé ou tous ceux du membre sont suspendus ; `attach-member` et `organisations/sync` 423 ; jeton du Hub (complet ou `act`) : espaces ACTIVE seulement (natif, spec `suspension-mcp`). Reprise par `reactivateWorkspace` natif. **Caches** (25/11/2026, une écriture acceptée après suspension pendant un déploiement) : la mémoire de 10 s de `core-entity-cache.service.ts` passe à 500 ms (remplacée le 06/12/2026 : mémoire résolue à 0 et version relue à chaque lecture, voir la section du 06/12), et la route ne répond qu'après un second vidage (une lecture en vol réécrivait l'ancien statut) et l'oubli des mémoires : un 200 veut dire fermé dans tous les processus (environ 2 s).

Écran (front) : `modules/veridian-suspension/components/VeridianSuspendedGate.tsx`, posé autour de `DefaultLayout` : un espace SUSPENDED n'affiche qu'une page pleine (« Cet espace est suspendu. Vos données sont conservées. Contactez Veridian. ») et un bouton « Se déconnecter », sans bannière de facturation ni menu. Patchs amont : une ligne dans `useCreateWorkspaceAppRouter.tsx`, et `usePageChangeEffectNavigateLocation.ts` ne redirige plus un espace suspendu vers Billing (test mis à jour). Français en dur, `.po` intacts.

Épreuves : specs `suspension-*.veridian.spec.ts`, `scripts/ci/mutations-suspension.sh` (étape CI), `scripts/ci/preuve-suspension.py` (deux espaces jetables, dont un témoin ; coupure en secondes, écran, webhook reporté).

**Inscription dynamique OAuth, redirections bornées (R1, avis amont GHSA-pg47-7c3r-fwfx sans correctif, 26/11/2026)** : `veridian-oauth/`, aucun patch amont. Un middleware monté sur `POST /oauth/register` refuse (400, `invalid_redirect_uri`, rien d'écrit) toute demande dont une `redirect_uri` n'est ni une boucle locale (http ou https vers `localhost`, `127.0.0.1`, `[::1]`, tout port et chemin) ni une adresse de retour d'assistant figée dans `is-oauth-redirect-uri-allowed-by-veridian.util.ts` : `https://claude.ai/api/mcp/auth_callback` (claude.com/docs/connectors/building/authentication), `https://chatgpt.com/connector_platform_oauth_redirect` et `https://chatgpt.com/connector/oauth/<identifiant>` (developers.openai.com/apps-sdk/build/auth). Adresse exacte, pas de port, de paramètres ni d'identifiants ; `claude.ai.exemple.com` refusé. Interrupteur `VERIDIAN_OAUTH_REDIRECT_POLICY=open` : comportement amont, sans image. Discovery, `/oauth/token` et le reste de l'OAuth natif inchangés (`registration_endpoint` toujours publié). Épreuves : spec `redirection-oauth.veridian.spec.ts`, `scripts/ci/mutations-oauth-redirection.sh` (étape CI), `scripts/ci/preuve-oauth-register.py <env>` (staging seulement).

**Webhooks filtrés par le rôle** (repris de l'amont 12e8fae471, PR #29150) : `call-webhook-jobs.job.ts` passe par `permissionsService.findReadableEvents` avec le rôle du webhook ; les champs non lisibles sont retirés de `record` et `updatedFields`, une mise à jour qui ne touche que des champs non lisibles n'est pas envoyée. `transform-event-batch-to-webhook-events.ts` perd l'option `readableRecordIds`. Épreuves : spec `webhook-champs-lisibles.veridian.spec.ts`, `scripts/ci/mutations-webhook-champs.sh` (étape CI). À la montée, si l'amont a ce code, retirer ce patch.

## Naissance d'un espace (27/11/2026, Robert : « toutes les fonctions actives dès le début »)

| Fichier | Ce qui change | Pourquoi | Test qui casse s'il disparaît |
|---|---|---|---|
| `veridian-ia/utils/identite-ia.util.ts`, `identite-ia.middleware.ts`, `build-ai-telemetry.util.ts`, `ai-agent-execution/` (`agent-run-turn`, `agent-step-loop`, `agent-runner`, `agent-run`, `ai-generate`, `agent-trigger-runner`), `chat-execution`, `agent-title-generation`, `ai-generate-text` controller, `workflow-execution-context`, `ai-agent.workflow-action.ts`, `map-error-to-stream-error.util.ts` | chaque appel au modèle dit s'il vient d'un geste (`utilisateur` : chat, bouton, workflow MANUEL, appel de session) ou d'un déclencheur (`automatique` : événement, planning, webhook, clé d'API) ; signé dans l'assertion VER-203 ; absent ou inconnu = `automatique` ; refus 403 `initiative_utilisateur_requise` du Hub remonté en code dédié | le Hub refuse son moteur abonnement aux appels automatiques (VER-278, Robert 29/11/2026 : l'abonnement d'un utilisateur ne sert qu'à son geste) | `initiative-ia.veridian.spec.ts`, `mutations-initiative-ia.sh` (9 sabotages), `identite-ia.veridian.spec.ts`, `mutations-identite-ia.sh`, `patch-survival.sh` |
| `modules/ai/components/AiChatConnectClaudeMessage.tsx` (neuf), `AiChatErrorRenderer.tsx`, `modules/veridian-ia/` (sidebar, hook, `buildVeridianHubConnectUrl.ts`), `ai/utils/aiChatErrorCode.ts`, serveur `liens-installation` (champ `hub`), `map-error-to-stream-error.util.ts` (`pas_de_branchement`) | « Connecter Claude » remplace « Connect your AI » et l'erreur IA « aucune IA branchée » : le bouton mène au parcours du Hub (`connecter=claude`), la clé d'API reste en option repliée (`cle=1`) ; l'URL du Hub vient de `HUB_URL` serveur, jamais codée en dur ; le code `pas_de_branchement` du Hub n'est pas réécrit | CONTRAT-HUB §5.24.2 (Robert 29/11/2026 : « quand y'a des features ia il faut dire connecter claude ») | `AiChatConnectClaudeMessage.veridian.spec.tsx`, `mutations-connecter-claude.sh` (5 sabotages), `initiative-ia.veridian.spec.ts`, `parcours-staging.py` (contrôle de la barre latérale), `patch-survival.sh` |
| `core-modules/veridian-hub-sso/services/veridian-hub-sso.service.ts` (`provisionTenant`, `enableNativeFeatureFlags`) | après `installBaseApps`, pose `VERIDIAN_NATIVE_FEATURE_FLAGS` sur le nouvel espace ; échec journalisé, non bloquant | l'amont n'active que deux drapeaux (`DEFAULT_FEATURE_FLAGS`, non modifié) ; un espace neuf doit naître avec le natif | `naissance-natif.veridian.spec.ts`, `mutations-naissance.sh` |
| `core-modules/veridian-hub-sso/constants/veridian-native-feature-flags.constant.ts` (neuf) | liste allumée et liste éteinte avec raison (IA, MCP, code Enterprise) | décision écrite au code, pas dans un réglage | même spec |
| apps de base (`deploy/crm-staging.nomad.hcl`, `deploy/crm-prod.nomad.hcl`) | `VERIDIAN_BASE_APPS` étendu à Dossiers et Téléphonie (même éditeur) | posées à la création par `installBaseApps` ; `installe` aurait posé aussi chez les espaces existants | `apps-de-base.veridian.spec.ts` |
| `workspace-manager/standard-objects-prefill-data/utils/prefill-workflows.util.ts` | la version du workflow natif « Create company when adding a new person » naît `DEACTIVATED` (Quick Lead reste actif) | sa première étape est du code, refusé chez nous (ROB-235) : il échouait à chaque personne créée. Espaces existants : `scripts/ci/desactiver-workflow-creer-societe.sh`, passage unique du 23/12/2026 (15 espaces, parente) ; un client qui le rallume en décide | `patch-survival.sh` (vu échouer au sabotage, 23/12) |

Restent éteints, et pourquoi : Google Meet (sortant Google toutes les 5 min par espace, compte Google à connecter), Formation (lit Academy, utile aux seuls clients Academy), Assistant Veridian et drapeaux IA (VERIDIAN_AI_DISABLED), MCP serveurs tiers, code Enterprise, Chantier et Infra (internes à Veridian), inscription, mot de passe, invitation, SSO, double authentification d'espace, suivi d'ouverture et de clics, courriel de Twenty.

## Interface sans commerce (29/11/2026, Robert : « le CRM est notre logiciel »)

Lot 1, interface seulement. Les fonctions Enterprise restent éteintes côté serveur ; leur réécriture clean-room (lot 2)
ne lit jamais le code EE. Garde : `scripts/ci/interface-sans-commerce.sh`, appelée par `patch-survival.sh --statique` ;
épreuve : `scripts/ci/mutations-interface-commerciale.sh` (7 sabotages).

| Fichier (`packages/twenty-front/src/`) | Ce qui change | Pourquoi | Test qui casse s'il disparaît |
|---|---|---|---|
| `modules/settings/enterprise/components/OrganizationAdornment.tsx` | ne rend plus rien (cadenas « Organization » et son lien d'achat) | étiquette commerciale sur chaque section | `interface-sans-commerce.sh`, `mutations-interface-commerciale.sh` |
| `modules/settings/components/SettingsEnterpriseFeatureGateCard.tsx` | ne rend jamais de carte ni de bouton, même réintroduite par un sync amont | classe : un appel futur ne peut plus vendre | idem |
| `modules/settings/security/components/SettingsSsoVeridianHubCard.tsx` (neuf) | « Veridian Hub sign-in » : SSO par le Hub, actif pour tous, rien à configurer | remplace la carte d'achat SSO | idem (contrôle positif) |
| `modules/settings/security/components/SettingsSecuritySettings.tsx` | SSO : carte Veridian sans entitlement ; Audit Logs : section entière seulement avec entitlement ; plus d'étiquette | pas de verrou, pas de section vide | idem |
| `modules/settings/data-model/object-details/components/tabs/ObjectSettings.tsx` | Validation rules : section seulement avec entitlement ; Related records sans étiquette | verrou retiré | idem |
| `pages/settings/ai/components/SettingsAiUsageTab.tsx` | sans accès : rien | usage IA Enterprise, IA coupée | idem |
| `modules/settings/admin-panel/ai/components/SettingsAdminAI.tsx` | carte des fournisseurs personnalisés retirée ; Usage par espace seulement avec accès | IA coupée | idem |
| `modules/settings/admin-panel/ai/hooks/useCustomAiProviderAccess.ts` | ne renvoie plus que `hasAccess` (phrases commerciales retirées) | | idem |
| `pages/settings/admin-panel/SettingsAdminNewAiProvider.tsx`, `SettingsAdminNewAiModel.tsx` | bannière « Activate » vers l'onglet Organisation retirée | onglet supprimé | idem |
| `modules/log-console/components/LogConsole.tsx` | source verrouillée : rien (styled morte retirée) | console sans ClickHouse | idem |
| `pages/settings/general/SettingsGeneral.tsx` | onglet Journaux seulement si la console existe (ClickHouse) | la page de verrou des journaux disparaît | idem |
| `modules/settings/event-logs/components/SettingsLogs.tsx` (supprimé) | page « Upgrade to access audit logs » | verrou | idem |
| `modules/settings/roles/components/SettingsRolesList.tsx` | « Create Role » seulement avec entitlement, sans étiquette | verrou | idem |
| `modules/settings/billing/components/SettingsBillingLimitSpenderSelect.tsx` | entrée « Upgrade to Organization » retirée | verrou | idem |
| `modules/settings/billing/components/SettingsBillingLimitsTable.tsx` | infobulle « require the Organization plan » retirée | verrou | idem |
| `modules/settings/roles/.../record-level-permissions/SettingsRolePermissionsObjectLevelRecordLevelSection.tsx` | sans plan Organization : rien (ni carte, ni étiquette) | verrou | idem |
| `modules/settings/admin-panel/hooks/useSettingsAdminTabs.ts`, `modules/settings/admin-panel/components/SettingsAdminTabContent.tsx` | onglet « Organization » (clé, achat) retiré de l'administration | page d'achat hors navigation | `interface-sans-commerce.sh` (`SETTINGS_ADMIN_TABS.ORGANIZATION`) |
| `pages/settings/enterprise/SettingsEnterprise.tsx`, `modules/settings/enterprise/components/EnterprisePlanModal.tsx` (supprimés) | page de clé et d'achat | non atteignable | `interface-sans-commerce.sh` |
| `modules/app/components/SettingsRoutes.tsx` | `/settings/enterprise` redirige vers l'administration (plus vers l'onglet retiré) | | |
| `modules/settings/hooks/useSettingsNavigationItems.tsx`, `pages/settings/veridian-ia/SettingsVeridianIa.tsx`, `modules/veridian-ia/components/VeridianIaSetup.tsx` | entrée et titre des réglages : « MCP et intégrations » ; titre du branchement : « Brancher un client MCP à Veridian » ; « Connecter Claude » reste l'unique libellé du parcours | lot de la parente (30/11/2026) : un seul libellé de connexion à Claude | `mutations-libelle-mcp.sh` (3 sabotages), `patch-survival.sh` (`exige`), `parcours-staging.py` (compte de « Connecter Claude » et absence de « Connect your AI ») |

Fonctions Enterprise dont l'interface est retirée, à réécrire en clean-room (lot 2) : validation rules, record-level
(partage d'enregistrements), rôles personnalisés, SSO (fournisseurs), rétention des audit logs, fournisseurs IA
personnalisés, usage IA par espace, limites de membres par espace, console Logs des sources Enterprise.
Restent à traiter (hors lot 1, pages de facturation non atteignables sans `IS_BILLING_ENABLED`) : textes « Upgrade » des
bannières de crédits et du choix de forfait (`modules/settings/billing`, `modules/information-banner/components/billing`).

## Intégrations hors de l'écran (01/01/2027, Robert : « idéalement elles ne sont même pas visibles »)

| Fichier | Ce qui change | Pourquoi | Test qui casse s'il disparaît |
|---|---|---|---|
| `settings/hooks/useSettingsNavigationItems.tsx`, `app/components/SettingsRoutes.tsx`, `modules/veridian-apps/` (neuf) | le menu « Applications », le catalogue et la fiche d'une app ne s'ouvrent qu'à un administrateur d'instance ; un client est mené à « MCP et intégrations » | les intégrations de base arrivent seules, les autres se font par l'IA de l'utilisateur ; rien n'est désinstallé, aucune donnée ne part | `VeridianApplicationsRoute.veridian.spec.tsx`, `useSettingsNavigationItems.test.tsx`, `patch-survival.sh` |

Restent visibles : « MCP et intégrations » (l'IA), « Développeurs » (ses clés d'API), Gmail, Agenda et IMAP (intégrations de base).

## Clés API créées depuis le Hub, et résultat des liaisons (01/01/2027, VER-276)

- `veridian-hub-sso/services/veridian-hub-api-key.service.ts` (neuf) et trois routes signées, `POST /api/hub/api-keys/{list,create,revoke}` (`tenant_id`, `hub_user_id`, puis `name` ou `key_id`). Signature du Hub seule, jamais un compte de service. Le CRM revérifie que la personne administre cet espace. La valeur de la clé n'est rendue qu'à la création, en `no-store`, et n'est ni gardée ni journalisée. Rôle « Intégrations », créé à la première clé : lire et écrire les fiches, sans réglages ni suppression définitive (le rôle natif « Member » ne peut pas porter de clé). Vingt clés actives au plus. Espace suspendu : création refusée (423), lister et couper restent ouverts. L'auteur est gardé (`core.keyValuePair`, `veridian.api_key_author:<id>`) et rendu dans la liste ; son retrait de l'espace coupe ses clés, un simple changement de rôle non. Épreuves : `mutations-cles-api-hub.sh`, `preuve-cles-api-hub.py <jetable A> <jetable B>`.
- `veridian-delegation` : après chaque action dans une autre app, le CRM rend le résultat au Hub (`POST /api/delegation/resultat`, CONTRAT-HUB §5.19.5 bis), en arrière-plan. Épreuve : `mutations-delegation.sh`.

## Révocation propagée à toutes les copies (06/12/2026)

Le cache de workspace (`workspace-cache.service.ts`) gardait en mémoire de chaque copie le résultat d'une lecture pendant 10 s (`MEMOIZER_TTL_MS`). Une invalidation ne vidait que la mémoire de la copie qui écrit : une autre copie servait donc une entrée modifiée ou révoquée jusqu'à 10 s après l'écriture. Correctif : la mémoire locale est conservée, mais la version Redis de la clé (`:hash`, quelques octets) n'est relue qu'à échéance de `LOCAL_TTL_MS` : 1 s pour le cache de workspace (`WORKSPACE_CACHE_VERSION_WINDOW_MS`), jetée si elle diffère. Aucun résultat résolu n'est réutilisé d'un appel à l'autre (`MEMOIZER_TTL_MS` = 0) : la déduplication ne porte que sur les appels simultanés. Pas de délai ajouté à l'écriture. Effet sur toutes les clés du cache de workspace (clés API, rôles, webhooks, métadonnées). Une écriture est visible au plus 1 s plus tard, au lieu de 10 s.

Même correctif dans le cache d'entités du cœur (`core-entity-cache.service.ts`, clés `workspaceEntity` pour la suspension et `userWorkspaceEntity` pour le retrait de membre) : version relue au plus toutes les 100 ms (valeur d'origine du 25/11), mémoire résolue à 0 (au lieu de 500 ms). Le module de règlement de suspension (`settle-core-entity-cache.util.ts`) reste nécessaire : une lecture en vol peut réécrire une ancienne valeur après l'écriture, que la vérification de version ne couvre pas.

Épreuves : `packages/twenty-server/src/engine/workspace-cache/services/__tests__/workspace-cache-revocation.veridian.spec.ts` (clés `apiKeyMap`, `flatWorkspaceMemberMaps`, `rolesPermissions`, attente de la fenêtre de 1 s) et `packages/twenty-server/src/engine/core-entity-cache/services/__tests__/core-entity-cache-revocation.veridian.spec.ts` (`workspaceEntity`, `userWorkspaceEntity`, attente de 150 ms) : deux copies sur un Redis commun, lecture après l'attente de la fenêtre ; sabotage (mémoire résolue d'origine : 10 s et 500 ms), 10 cas sur 10 rouges. `scripts/ci/preuve-revocation-cle.py` (prod, codes 0/1/2).

## Connexion par le fournisseur OIDC du Hub (VER-275, 11/12/2026)

Décision de Robert (29/11) : une seule porte, l'OIDC standard du Hub ; le rebond HMAC est coupé plus tard, après preuve.

Code neuf : `packages/twenty-server/src/engine/core-modules/veridian-hub-oidc/` (départ `/auth/hub/connexion`, retour `/auth/hub/retour`, déconnexion `/auth/hub/deconnexion`, back-channel `/auth/hub/deconnexion-canal`). Bibliothèque : `openid-client` 5.7, déjà en dépendance du serveur (découverte, code + PKCE, vérification de l'id_token) ; le logout_token est vérifié par `crypto` (ES256 seul). Clean-room : rien de `core-modules/sso` (Enterprise) n'est lu ni repris.

Patchs inline, chacun couvert par la CI :
- `veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` (`welcome`) : connexion automatique en `prompt=none` (une tentative, mêmes gardes du §6bis.8.0), bouton « Se connecter », déconnexion par le Hub quand une session OIDC existe ; sans les trois variables, comportement du rebond inchangé.
- `veridian-hub-sso/utils/build-sign-in-page.util.ts` : libellé du bouton paramétrable.
- `veridian-hub-sso/services/veridian-hub-sso.service.ts` : `revokeSessionsOfHubUser` (révocation par hub_user_id, même appel que `revoke_sessions`), `consumeHubLogoutJti` (jti du logout_token à usage unique, le contrôleur OIDC n'injecte pas le cache lui-même : 12/12, le serveur staging ne démarrait plus) ; le module exporte les services réutilisés.
- `veridian-hub-sso/controllers/veridian-hub-sso.controller.ts` (`issue-magic-link`, CONTRAT-HUB §6bis.8.3 du 12/12) : `emprunt` lu (`utils/parse-hub-emprunt.util.ts`) ; illisible ou passé : 400 `emprunt_expire` ; présent : lien émis sans toucher rôle ni délégation, ligne `emprunt_entree` au journal. `VERIDIAN_REBOND_COUPE=true` coupe le rebond : entrée sans emprunt refusée en 410 `rebond_coupe`, l'emprunt (`hub open`) reste la seule porte. Spec `rebond-coupe.veridian.spec.ts`. Une organisation de `veridian_orgs` sans `role` (simple membre, Hub ab211c7) est tolérée : aucun rôle inventé (spec du retour).
- `veridian-delegation` : `poigneesAtSignIn` (POST `/api/delegation/poignees`, signé comme `paires`) ; un échec ne bloque jamais la connexion.
- Emprunt borné à `expire_le` (VER-263, CONTRAT-HUB §6bis.8.3, 12/12) : module neuf `veridian-emprunt/` (marque Redis par jeton de connexion, jti du rafraîchissement et empreinte du jeton d'accès, durée = rafraîchissement + reste jusqu'à expire_le). `issue-magic-link` pose la marque (`emprunt_journalise: true`) via `veridian-hub-sso/services/veridian-hub-sso.service.ts` (`issueMagicLinkUrl`, `buildMagicLink`, paramètre `emprunt` ajouté). Patchs amont, chacun marqué `VER-263` :
  - `auth/auth.resolver.ts` (`getAuthTokensFromLoginToken`) : refus à l'échange si expiré, attache la marque à la paire, puis session ; injection de `VeridianEmpruntService`.
  - `user-session/services/user-session.service.ts` (`issueSessionForTokenPair`, `createSession`) : la session prend la marque de sa paire, plafonnée à `expire_le`, journal `emprunt_session` ; injection du service.
  - `user-session/types/create-user-session-input.type.ts` : champ `emprunt?`.
  - `auth/token/services/renew-token.service.ts` (`generateTokensFromRefreshToken`) : refus avant consommation si expiré, propagation de la marque à la nouvelle paire ; injection du service.
  - `auth/token/services/access-token.service.ts` (`validateToken`) : jeton d'accès porteur refusé si marqué et expiré ; injection du service.
  - `veridian/veridian.module.ts` : import de `VeridianEmpruntModule` (global). Spec `veridian-emprunt/__tests__/emprunt-borne.veridian.spec.ts`, sabotages `scripts/ci/mutations-emprunt-borne.sh`.
  - Non couvert par une spec unitaire : le câblage de l'échange dans `auth.resolver.ts` et l'émission dans le contrôleur (preuve à faire par parcours staging avec emprunt). Le refus d'une session (cookie) à l'échéance n'est pas journalisé : seul le refus au renouvellement et au jeton porteur l'est.

Configuration : `HUB_OIDC_ISSUER`, `HUB_OIDC_CLIENT_ID`, `HUB_OIDC_CLIENT_SECRET` (job `crm`, prod seulement ; pas de client staging). Preuves : `veridian-hub-oidc/__tests__/*.veridian.spec.ts` contre un faux Hub local (state, nonce, PKCE, signature, audience, expiration, émetteur, logout_token : alg, signature, émetteur, audience, fenêtre, événement, nonce, jti, rejeu) ; sabotages dans `scripts/ci/mutations-oidc-hub.sh`.

## Compte de service du Hub (VER-283, 12/12/2026)

Mission : les agents du bastion administrent le CRM avec un jeton de compte de service du Hub (CONTRAT-CLI §6.5) au lieu de la super-clé HMAC partagée. La super-clé reste en service : le Hub s'en sert encore, et `issue-magic-link` reste HMAC seul.

Code neuf : `packages/twenty-server/src/engine/core-modules/veridian-hub-sso/utils/verify-hub-service-call.util.ts`. Vérification ES256 faite par `crypto` seul (signature, `alg`, `iss`, `aud` = `crm`, `exp`, tolérance 30 s), puis contrôle des claims : `veridian_sujet` = `service`, pas d'`email`, pas de `veridian_org` (compte plateforme seulement), `veridian_compte` = `sub`, durée ≤ 15 min, portée `apps:ecriture:crm` (ou `apps:lecture:crm` sur les GET). Clés du Hub lues sur `HUB_SERVICE_JWKS_URL`, cache par URL, relecture au plus une fois par minute sur clé inconnue (rotation).

Patch inline : `veridian-hub-sso/controllers/veridian-hub-sso.controller.ts`. `isAuthenticHubCall` accepte un `Authorization: Bearer` avant le contrôle HMAC ; un en-tête Bearer mal formé est refusé, sans repli sur HMAC. `issue-magic-link` passe `allowServiceToken: false` et répond 403 `service_token_not_allowed`. Journal : `service_call` (veridian_compte, jti, méthode, route) à chaque appel accepté, `service_refused` (motif) à chaque refus.

Routes ouvertes au jeton : toutes les routes `isAuthenticHubCall` sauf `issue-magic-link`. Jamais les données d'un espace client.

Configuration : `HUB_SERVICE_ENABLED` (porte fermée par défaut, `true` en prod seulement), `HUB_SERVICE_ISSUER` (défaut `https://app.veridian.site`), `HUB_SERVICE_JWKS_URL` (défaut `https://app.veridian.site/.well-known/jwks.json`). Staging : porte fermée, le Hub de staging n'étant pas servi.

Pas de nouvelle dépendance. Pas de provider Nest ajouté : le contrôleur garde son constructeur, donc aucune spec amont ne change de bouchon.

Refus d'une session cookie d'emprunt à l'échéance : `veridian-emprunt/services/veridian-emprunt.service.ts` (`marquerSession`, `journaliserRefusSession`). À la création d'une session d'emprunt (`createSession`), la marque est gardée en Redis sous `veridian-emprunt:session:<id>` avec le TTL de la marque. Elle n'est lue qu'au refus (`resolveSession`, cache ou base, session non révoquée) : une ligne `emprunt_refuse point=session_cookie id=… par=… hub_user_id=… expire_le=…`, une par session et par minute (anti-répétition à TTL 60 s). Aucune colonne ni migration sur la table des sessions.

Preuves : `veridian-hub-sso/__tests__/compte-service.veridian.spec.ts` (clé ES256 générée dans le test, JWKS simulé par `fetch`) ; `veridian-emprunt/__tests__/emprunt-refus-session.veridian.spec.ts`. Sabotages : `scripts/ci/mutations-compte-service.sh` (14), `scripts/ci/mutations-emprunt-borne.sh` (14, dont 10 à 14 ajoutés pour le refus de session). Matrice : `.github/workflows/veridian-crm-ci.yaml` (`mutations-compte-service`).

## Envoi Gmail par le Hub (VER-296, 19/12/2026)

Mission : le compositeur natif de Twenty (« Nouveau message » d'une fiche contact ou opportunité) envoie depuis la boîte Gmail de la personne par le Mail Gateway du Hub (CONTRAT-MAIL §4.1, `gmail.send` seul, client `veridian-envoi-gmail`). La connexion Google native (lecture, agenda, envoi) s'y ajoute : rallumée en prod le 28/12/2026 (Robert), le client « Veridian CRM Web » étant passé en production chez Google (non vérifié : écran d'avertissement, 100 personnes au plus). Coupée du 19/12 au 28/12 parce qu'en mode test ses jetons mouraient à 7 jours (mesuré : authFailedAt à J+7 sur deux espaces).

**Une boîte, un seul compte (28/12).** Qui connecte par Google une boîte déjà posée par le Hub la reprend : `utils/connexion-native.util.ts`, appelé par `google-apis.service.ts` (patch inline), efface son `externalAccountId` (l'envoi passe alors par l'API Gmail) et donne à son canal les réglages d'une connexion neuve (lu, contenu en « métadonnées » tant que la personne n'a pas choisi). `VeridianHubBoitesService` ne repose pas de boîte du Hub à une adresse connectée nativement ; déconnectée, elle revient. Avant, la lecture restait coupée et l'envoi continuait par le Hub.

**45 mails par lot chez Google (28/12).** 6 000 unités par minute et par boîte, 60 par mail lu en entier depuis mai 2026 : le lot natif de 400 est
toujours refusé, aucun mail n'entrait. À 90, un lot retardé tombait dans la même minute que le suivant : un sur quatre refusé, et plus de place pour un
envoi. `utils/lot-gmail.util.ts`, branché dans `messaging-messages-import.service.ts` (patch inline) ; les autres fournisseurs gardent le lot natif.
Première lecture de 14 755 mails : environ 5 h 30. Palier par défaut de Google : jamais facturé, il ralentit.
À proposer à l'amont.

**Un déploiement ne vide plus une lecture en cours (28/12).** Le job de migration rejoue `cache:flush` à chaque synchronisation Argo CD, et les listes de mails et
de rendez-vous à lire vivent dans ce cache : la boîte se disait à jour sans rien avoir lu. `cache:flush` sans nom garde désormais `module:messaging` et
`module:calendar` (`flush-cache.command.ts`, patch inline). Boîte déjà touchée : `messaging:reset-channel -w <espace> -c <canal>`, après avoir compté les
mails sans boîte, que cette commande supprime.

Code neuf : `packages/twenty-server/src/engine/core-modules/veridian-gmail-envoi/`. Une boîte du Hub devient un compte connecté Google SANS jeton (`externalAccountId` = `veridian-hub:<account_id>`, scope `gmail.send`, aucun jeton). Son canal de messages a la synchronisation coupée (`isSyncEnabled` false, `PENDING_CONFIGURATION`) : rien ne lit la boîte, mais l'envoi natif garde le message envoyé dans la chronologie de la fiche (fil, participants, date). `POST /rest/veridian-gmail/synchroniser` (session standard seule) les crée, met à jour, retire. `GET /veridian/gmail/retour` : page publique où revient la fenêtre du Hub, CSP à empreinte. Front : `modules/veridian-gmail/hooks/useVeridianBoitesGmail.ts` (fenêtre surgissante vers `<HUB>/api/gmail/connect`, message de la page de retour, synchronisation, rafraîchissement des comptes). Interface en français : l'adresse porte `hl=fr`, que le Hub transmet à Google (30/12) ; sinon l'écran s'ouvre en anglais. Test `useVeridianBoitesGmail.veridian.spec.tsx`, clic réel en prod sans consentement : `scripts/ci/preuve-ecran-google.sh`.

Patchs inline :
- `messaging-message-outbound.service.ts` : une boîte du Hub part par `VeridianHubGmailOutboundService` (MIME natif, `toMailComposerOptions`), jamais par l'API Gmail ; brouillons refusés.
- `message-import-manager/services/messaging-message.service.ts` : avant la déduplication par Message-ID, `rattacherEnvoisVeridian` rend à un mail réimporté (IMAP) le Message-ID de son envoi par le Hub : clé en en-tête `X-Veridian-Envoi`, sinon même expéditeur, destinataire et objet à 5 min ; il se fusionne au sortant, pas de doublon (Gmail réécrit le vrai Message-ID).
- `messaging-send-manager.module.ts` : importe `VeridianGmailEnvoiCoeurModule` (services seuls, sans contrôleur ni garde).
- `connected-account.resolver.ts` (+ `connected-account-metadata.module.ts`) : supprimer ou déconnecter une boîte du Hub dans Réglages → Comptes la révoque chez Google par le Hub (`POST /api/mail/gmail/deconnecter`), puis l'efface ; refus du Hub : rien n'est retiré.
- `email-composer.service.ts` : une boîte du Hub envoie sans canal de synchronisation, comme un compte SMTP seul.
- `SettingsAccountsListEmptyStateCard.tsx` : sans connexion Google native, la carte `VeridianGmailBientotCard` annonce la connexion Gmail directe pour bientôt (IMAP en attendant) ; test `VeridianGmailBientotCard.veridian.spec.tsx`.
- `accounts/utils/filterConnectedAccountsAbleToSendEmail.ts`, `findFirstConnectedAccountAbleToSendEmail.ts` : un compte archivé ne s'offre plus comme expéditeur (doublon d'une boîte morte, 19/12) ; test `filterConnectedAccountsAbleToSendEmail.veridian.spec.ts`.
- `WidgetActionMessageCompose.tsx` (+ son test) : le menu « Nouveau message » montre toujours « Relier une boîte Gmail » ; sans compte d'envoi, il n'envoie plus vers les réglages natifs.

Garde : seule la personne propriétaire de la boîte, dans sa session standard, envoie (ni workflow, agent, clé API, application, emprunt) ; fusible 20 envois par 10 min et par personne ; plafond Gmail journalier tenu par le Hub. Configuration : `HUB_URL`, `HUB_MAIL_CLIENT_ID`, `HUB_MAIL_CLIENT_SECRET` (lues dans `nomad/jobs/crm` sous `HUB_MAIL_CRM_CLIENT_ID` / `HUB_MAIL_CRM_CLIENT_SECRET`, compte de service plateforme `crm-mail`, portée `mail:envoi`, créé par le Hub). Absentes : « pas disponible », rien d'autre ne change.

Preuves : `veridian-gmail-envoi/__tests__/gmail-envoi.veridian.spec.ts`, `connexion-native.veridian.spec.ts`, `lot-gmail`, `vidange-cache.veridian.spec.ts`. Sabotages : `scripts/ci/mutations-gmail-hub.sh` (50). En préprod, vrais services et vraie base, réponses de Google simulées : `scripts/ci/preuve-connexion-native.sh <espace jetable>`.

## Relais SMTP de Google refusé aux comptes d'utilisateurs (24/12/2026, parente)

Le relais SMTP de Google Workspace reconnaît des adresses de sortie sans identifiant. Sans STARTTLS, `smtp-relay.gmail.com`
n'annonce pas AUTH, et nodemailer n'en tente donc aucune (mesuré depuis le worker de prod) : un compte IMAP/SMTP réglé en
sécurité « NONE » enverrait au nom du domaine depuis nos pods. Vu en prod sur prod-b16e289 : enregistrement accepté, seul
Google coupait (421, IP non déclarée).

| Fichier | Ce qui change | Test qui casse s'il disparaît |
|---|---|---|
| `core-modules/veridian-relais-google/utils/est-relais-smtp-google.util.ts` (neuf) | refus par le nom et par toute adresse qui résout vers le relais (CNAME, IP directe) ; fail-closed si le relais ne se résout pas | `est-relais-smtp-google.veridian.spec.ts` |
| `imap-smtp-caldav-connection/services/imap-smtp-caldav-connection.service.ts` | refus à l'enregistrement (`validateAndTestConnectionParameters`), même test de connexion coupé | `patch-survival.sh`, parcours de prod (`parcours-node02.sh`) |
| `messaging/.../smtp/providers/smtp-client.provider.ts` | refus à chaque ouverture du client SMTP (comptes enregistrés avant) | `patch-survival.sh` |

## Refus d'exécution de code journalisés (24/12/2026, parente : « une tentative doit se voir »)

Un déclencheur cron refusé par la liste blanche (ROB-235) était avalé sans journal. `logic-function-executor.service.ts`
appelle `journaliserRefusCode` (neuf, `core-modules/veridian-code-refuse/`) dans `admitExecution`, là où naît le refus.
La ligne `VERIDIAN_CODE_REFUSE workspace=… application=… logicFunction=… workflow=…` est comptée par l'alerte Loki
`vrd-crm-code-refuse` (veridian-cluster/plateforme/alertes, une ligne suffit). Format gardé par
`ligne-refus-code.veridian.spec.ts` (expression de l'alerte), appel gardé par `patch-survival.sh`. Bruit de fond mesuré
en prod le 24/12 : 0 en une heure ; refus provoqué à 08:04 dans un espace de test.

## Langue du Hub (25/12/2026, Robert : « apps multilingues » ; format fixé par le Hub)

Mesuré en prod le 25/12 : les 16 comptes nés en `en` (défaut natif de `sign-in-up.service.ts`), donc des clients français
voyaient l'anglais. Code neuf `veridian-hub-sso/utils/locale-du-hub.util.ts` : étiquette BCP 47 ramenée à sa langue
(`fr`, `fr-FR` → `fr-FR`), inconnue → rien. `veridian-hub-sso.service.ts` : un compte neuf naît dans la langue reçue, `fr-FR`
sans elle ; `appliquerLocale` pose une langue reçue sur le compte, chaque `userWorkspace` (lu par le serveur) et chaque
`workspaceMember` (lu par le front), seulement si elle diffère ; jamais sous emprunt. Entrées : provisioning (`locale`,
ou `metadata.locale`), rattachement, `users/sync`, rebond (`locale` du corps) et OIDC (claim `locale`, portée `profile`).
Sans langue reçue, un compte existant garde la sienne. Le Hub fait foi : un choix fait dans le CRM revient à celui du Hub à
la connexion suivante. Gardé par `locale-hub.veridian.spec.ts` et `mutations-locale-hub.sh` (7 sabotages, 25/12).

## Fichiers servis sur l'hôte de leur espace (26/12/2026, signalé par Robert : appel muet sur veridian-4)

Les URL signées de `/file` (`file-url.service.ts`) et l'adresse d'envoi direct (`file-upload-target.service.ts`) portaient
`SERVER_URL` (crm.app…), alors que la page est sur le sous-domaine de l'espace : la CSP `'self'` (VER-265) bloquait
`media-src`, `img-src` et `connect-src`, et `/file` ne rend aucun en-tête CORS. Enregistrement d'appel à 0:00, « Failed to
fetch » au téléchargement. Code neuf `veridian-file-host/` : l'origine de l'espace (domaine personnalisé actif, sinon
sous-domaine) par `WorkspaceDomainsService.buildWorkspaceURL`, l'espace lu dans le cache d'entités ; `SERVER_URL` en repli.
Ni la CSP ni le CORS ne s'ouvrent. Gardé par `hote-fichier.veridian.spec.ts` et `mutations-hote-fichier.sh` (4 sabotages).

## CRM réservé aux offres payantes (VER-300, 27/12/2026, Robert : « le CRM pour les upsells »)

Le Hub est seul juge du droit et l'écrit avant d'appeler le CRM. Ici, une seconde barrière, sur la seule CRÉATION d'un espace :
`POST /api/tenants/provision` accepte `acces` (ou `metadata.acces`) = `achat`, `essai`, `offert` ou `historique`
(`veridian-hub-sso/utils/acces-crm.util.ts`), gardé sur le lien tenant ; toute autre valeur : 400 `invalid_acces`.
`VERIDIAN_CRM_ACCES_EXIGE=true` : sans motif, 403 `crm_access_required`, rien n'est écrit. Un espace déjà créé, ses membres, ses
clés et ses sessions ne passent pas par ce contrôle. Un compte sans espace, une fois passé par le Hub, voit « Le CRM fait partie
de Veridian Team » et un lien vers la facturation du Hub (`/dashboard/billing`, ou `VERIDIAN_CRM_ACHAT_URL`).
Motifs envoyés par le Hub : achat et essai (Stripe Team), offert (`app-access`, ouverture admin), historique (ligne figée avant le 25/12).
Gardé par `naissance-natif.veridian.spec.ts`, `hub-oidc-retour.veridian.spec.ts` et `mutations-naissance.sh`.

## Verrou des jobs à deux minutes (27/12/2026, deux workers en prod)

`message-queue/drivers/bullmq.driver.ts` : `lockDuration` a un plancher de 120 s (`veridian-lock-duration-min-ms.constant.ts`). Avec
le verrou natif de 30 s, un worker gelé plus de 30 s pendant un job le voit repris par l'autre worker, donc joué deux fois ; un gel
de 20 s a été relevé en prod le 27/12, sur un nœud chargé. Contrepartie : après un arrêt brutal, la reprise attend jusqu'à
2 min 30. Gardé par `verrou-des-jobs.veridian.spec.ts`.

## Message-ID stable (27/12/2026, deux workers)

`email/email.service.ts` pose le `messageId` à la mise en file. Un envoi SMTP accepté puis coupé avant la réponse repart
forcément : le message repris garde ainsi le même identifiant. Gardé par `message-id-stable.veridian.spec.ts`, éprouvé en
préprod par `preuve-mail-worker.py`. Le pilote reste `logger` en prod.

**Il ne masque pas le doublon** : Gmail affiche les deux copies d'un même Message-ID, dans la même conversation (essai du 28/12/2026).
À faire avant de quitter `EMAIL_DRIVER=logger` : noter chaque mail accepté par le serveur d'envoi et ne pas renvoyer un mail noté.

## Aperçu des fichiers reçus d'un tiers (vérifié le 28/12/2026 sur `@cyntler/react-doc-viewer` 1.17.1)

Un texte est lu par `readAsText` et rendu par React comme une chaîne, donc échappé ; un HTML s'ouvre dans un cadre `sandbox` sans
`allow-scripts` ; la CSP (`script-src` sans `unsafe-inline`, `frame-src 'self'`) borne le reste. Aucun chemin d'exécution trouvé :
rien à corriger, à revoir à la prochaine version du paquet. Les documents Office passent par un cadre de Microsoft, que la CSP
bloque : rien ne sort, leur aperçu reste vide.

## Reprise pendant une bascule Redis (28/12/2026, Redis à trois serveurs)

Mesuré en préprod, maître supprimé : 6 à 8 créations sur 60 rendaient « Socket closed unexpectedly », aucune n'était écrite en
base. `cache-storage/utils/retenter-pendant-bascule-redis.util.ts` rejoue jusqu'à 25 s les commandes sans effet double (lectures,
`set` simple, `del`, ensembles) du cache et des sessions, et le script du limiteur de débit. Verrous (`NX`), compteurs, `sPop` et
autres scripts gardent leur erreur. Branché dans `cache-storage.module-factory.ts`, `session-storage.module-factory.ts` et
`throttler.service.ts`. Gardé par `bascule-redis.veridian.spec.ts`, éprouvé par `preuve-deux-workers.py --vagues D` : 0 refus sur 180 après
correctif. Les 2 livraisons manquantes de la première bascule ne prouvent pas une perte de Redis : la limite native de 60 webhooks
par minute, alors en place, en jette aussi.

## Copie confirmée des tâches (28/12/2026, Redis à trois serveurs)

`message-queue/utils/ajouter-avec-copie-confirmee.util.ts`, branché dans `bullmq.driver.ts` : pour les files webhook, mail,
événements et workflow, la mise en file attend qu'un second serveur ait la tâche (`WAIT`). Copie non confirmée ou connexion
tombée entre-temps : la tâche est remise sous le même identifiant, que Redis ignore s'il le connaît déjà. Au-delà de 25 s, la
requête se termine et `veridian_copie_non_confirmee` est journalisé. Actif seulement avec `VERIDIAN_REDIS_COPIES=1` : la prod, sur
un Redis seul, ne le pose pas. Gardé par `copie-confirmee.veridian.spec.ts`.

**Éteint partout.** Dix arrêts forcés du maître en préprod, 75 créations chacune : 0 refus, 0 perte, 0 doublon, avec comme sans. Coût : 18 ms
par mise en file. L'arrêt forcé laisse Redis finir ses copies : seule la mort brutale d'une machine peut justifier ce code. Si
l'essai de l'infra ne montre pas de gain non plus, le retirer.

## Tâches refusées pendant un passage de main (28/12/2026, Redis à trois serveurs)

Un arrêt NORMAL du maître (mise à jour, vidage de machine) refuse les écritures en `READONLY` le temps du relais. La mise en file
échouait après l'enregistrement de la fiche : 4 fiches sur 75 sans historique, 2 webhooks jamais partis, aucune erreur rendue.
`redis-client/renvoyer-script-refuse.util.ts` (`reconnectOnError` du client des files, serveur et worker) renvoie le script refusé au
nouveau maître ; `bullmq.driver.ts` retente aussi la mise en file, 25 s au plus. Gardé par `renvoyer-script-refuse.veridian.spec.ts`
et `preuve-deux-workers.py --vagues D --arret-normal`, qui compte aussi les fiches sans historique.

Un envoi peut toujours être rejoué. `X-Veridian-Webhook-Event-Id` (`webhook/utils/identifiant-evenement-webhook.util.ts`) reste le même
d'un essai à l'autre, contrairement au nonce et à la signature : c'est lui que le destinataire compare.

Validé en préprod (`2bcaca6`) : cinq arrêts normaux, 375 créations, 0 refus, 0 perte, 0 fiche sans historique, 0 doublon.
