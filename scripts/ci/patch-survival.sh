#!/usr/bin/env bash
# patch-survival.sh — échoue quand un patch Veridian disparaît (sync amont, erreur).
# Joue les *.veridian.spec du serveur, puis vérifie que le code garde ses coupures.
# Sortie : 0 patchs présents · 1 patch absent · 2 mesure non aboutie

set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

SERVEUR=packages/twenty-server/src
echec=0

exige() {
  local fichier="$1" motif="$2"
  [ -f "$fichier" ] || { echo "NON ABOUTI : $fichier introuvable"; exit 2; }
  if ! grep -qF -- "$motif" "$fichier"; then
    echo "PATCH ABSENT : $fichier ne contient plus « $motif »"
    echec=1
  fi
}

exige "$SERVEUR/engine/core-modules/auth/constants/max-workspaces-without-organization-key.constant.ts" "Number.MAX_SAFE_INTEGER"
exige "$SERVEUR/engine/core-modules/auth/services/sign-in-up.service.ts" "if (!TWENTY_ICONS_BASE_URL)"
exige "$SERVEUR/modules/contact-creation-manager/services/create-company.service.ts" "if (!TWENTY_COMPANIES_BASE_URL)"
exige "$SERVEUR/engine/core-modules/tool/tools/search-help-center-tool/search-help-center-tool.ts" "HELP_CENTER_SEARCH_ENABLED"
exige "$SERVEUR/engine/core-modules/core-engine.module.ts" "    VeridianModule,"
exige "$SERVEUR/engine/core-modules/dpa/services/dpa.service.ts" "We host, so Twenty is never the processor."
exige "$SERVEUR/engine/core-modules/impersonation/services/impersonation-authorization.service.ts" "WORKSPACE_IMPERSONATION_CLOSED: boolean = true"
exige "$SERVEUR/engine/workspace-manager/workspace-migration/workspace-migration-runner/services/workspace-migration-runner.service.ts" "tryShareWorkspaceMetadataLockInTransaction("
exige "$SERVEUR/engine/workspace-manager/workspace-migration/workspace-migration-runner/services/deferred-workspace-migration-action-runner.service.ts" "withSharedWorkspaceMetadataLock("
exige "$SERVEUR/engine/core-modules/workspace/services/workspace.service.ts" "getWorkspaceMetadataLockName(workspace.id),"
exige "$SERVEUR/engine/core-modules/application/application-install/jobs/trigger-install-application.job.ts" "runUnlessBeingDeleted("
exige "$SERVEUR/engine/core-modules/application/application-install/jobs/trigger-uninstall-application.job.ts" "runUnlessBeingDeleted("
exige "$SERVEUR/engine/core-modules/application/application-upgrade/jobs/trigger-upgrade-application.job.ts" "runUnlessBeingDeleted("
exige "$SERVEUR/engine/core-modules/application/pre-installed-apps/pre-installed-apps.service.ts" "runUnlessBeingDeleted("
exige "$SERVEUR/engine/api/common/common-query-runners/common-destroy-many-query-runner.service.ts" "isAutomatedCaller(authContext) ? 'soft-delete' : 'delete'"
exige "$SERVEUR/engine/trash-cleanup/services/trash-cleanup.service.ts" "VERIDIAN_MIN_TRASH_RETENTION_DAYS"
exige "$SERVEUR/engine/api/mcp/controllers/mcp-core.controller.ts" "markRequestAsAutomated(request);"
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/veridian-hub-sso.module.ts" "    VeridianRetraitModule,"
exige "$SERVEUR/engine/workspace-manager/workspace-migration/workspace-migration-runner/services/workspace-migration-runner.service.ts" "await keepDeletedStructure({"
exige "$SERVEUR/engine/api/common/common-query-runners/common-merge-many-query-runner.service.ts" "await keepMergeBefore("
exige "$SERVEUR/engine/workspace-manager/standard-objects-prefill-data/utils/prefill-workflows.util.ts" "        status: 'DEACTIVATED',"
exige "$SERVEUR/engine/core-modules/imap-smtp-caldav-connection/services/imap-smtp-caldav-connection.service.ts" "(await estRelaisSmtpGoogle(validatedProtocolParams.host))"
exige "$SERVEUR/modules/messaging/message-import-manager/drivers/smtp/providers/smtp-client.provider.ts" "(await estRelaisSmtpGoogle(smtpParams.host)) ||"
exige "$SERVEUR/engine/core-modules/logic-function/logic-function-executor/logic-function-executor.service.ts" "      journaliserRefusCode({"
exige "$SERVEUR/engine/core-modules/veridian/veridian.module.ts" "    VeridianHubSsoModule,"
exige "$SERVEUR/engine/core-modules/veridian/veridian.module.ts" "    VeridianHubMcpModule,"
exige "$SERVEUR/engine/core-modules/veridian/veridian.module.ts" "    VeridianPgModule,"
exige "$SERVEUR/engine/core-modules/veridian/veridian.module.ts" "    VeridianIaModule,"
exige "$SERVEUR/engine/core-modules/veridian/veridian.module.ts" "    VeridianDelegationModule,"
exige "$SERVEUR/engine/core-modules/veridian/veridian.module.ts" "    VeridianGmailEnvoiModule,"
exige "$SERVEUR/modules/messaging/message-outbound-manager/services/messaging-message-outbound.service.ts" "return this.veridianHubGmailOutboundService.sendMessage("
exige "$SERVEUR/modules/messaging/message-outbound-manager/messaging-send-manager.module.ts" "    VeridianGmailEnvoiCoeurModule,"
exige "$SERVEUR/engine/core-modules/tool/tools/email-tool/email-composer.service.ts" "      estBoiteHub(connectedAccount);"
exige "$SERVEUR/modules/messaging/message-import-manager/services/messaging-message.service.ts" "await rattacherEnvoisVeridian(messages, messageRepository as never);"
exige "$SERVEUR/engine/metadata-modules/connected-account/resolvers/connected-account.resolver.ts" "    await this.veridianHubBoitesService.revoquer(compte);"
exige "$SERVEUR/engine/metadata-modules/connected-account/connected-account-metadata.module.ts" "    VeridianGmailEnvoiCoeurModule,"
exige packages/twenty-front/src/modules/page-layout/widgets/messages/components/WidgetActionMessageCompose.tsx "Relier une boîte Gmail"
exige packages/twenty-front/src/modules/settings/accounts/components/SettingsAccountsListEmptyStateCard.tsx "<VeridianGmailBientotCard />"
exige packages/twenty-front/src/modules/accounts/utils/filterConnectedAccountsAbleToSendEmail.ts "!isDefined((connectedAccount as { archivedAt?: string | null }).archivedAt)"
exige packages/twenty-front/src/modules/accounts/utils/findFirstConnectedAccountAbleToSendEmail.ts "!isDefined((connectedAccount as { archivedAt?: string | null }).archivedAt)"
exige deploy/crm-prod.nomad.hcl "CALENDAR_PROVIDER_GOOGLE_ENABLED=false"
exige deploy/crm-prod.nomad.hcl "MESSAGING_PROVIDER_GMAIL_ENABLED=false"
exige "$SERVEUR/engine/core-modules/veridian/veridian.module.ts" "    VeridianOauthModule,"
exige "$SERVEUR/engine/core-modules/veridian-oauth/veridian-oauth.module.ts" "VeridianOauthRedirectPolicyMiddleware"
exige "$SERVEUR/engine/core-modules/veridian-oauth/veridian-oauth-redirect-policy.middleware.ts" "isOauthRedirectPolicyOpen()"
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts" "veridianGrantService.storeAtSignIn("
exige packages/twenty-shared/src/types/SettingsPath.ts "VeridianIa = 'connect-ai'"
exige packages/twenty-front/src/modules/app/components/SettingsRoutes.tsx "path={SettingsPath.VeridianIa}"
exige packages/twenty-front/src/modules/settings/hooks/useSettingsNavigationItems.tsx "path: SettingsPath.VeridianIa"
exige packages/twenty-front/src/modules/settings/hooks/useSettingsNavigationItems.tsx "!canSeeApplications ||"
exige packages/twenty-front/src/modules/app/components/SettingsRoutes.tsx "<Route element={<VeridianApplicationsRoute />}>"
exige packages/twenty-front/src/modules/navigation/components/MainNavigationDrawerScrollableItems.tsx "<VeridianIaNavigationItem />"
exige packages/twenty-front/src/modules/settings/mcp/components/SettingsMcpSetup.tsx "<VeridianIaSetup />"
exige "$SERVEUR/database/typeorm/core/core.datasource.ts" "...getVeridianPgPoolResilience()"
exige "$SERVEUR/engine/workspace-query-executor/services/workspace-query-executor.service.ts" "...getVeridianPgPoolResilience()"
exige "$SERVEUR/engine/core-modules/veridian-hub-mcp/veridian-hub-mcp.module.ts" "forRoutes({ path: ApiPath.Mcp"
exige "$SERVEUR/engine/core-modules/logic-function/logic-function-executor/logic-function-executor.service.ts" "!isLogicFunctionAllowedByVeridian({"
exige "$SERVEUR/engine/core-modules/logic-function/logic-function-drivers/drivers/local/utils/build-local-child-process-node-flags.util.ts" "Veridian (30/11/2026) : pas de --allow-addons"
exige "$SERVEUR/engine/core-modules/application/application-install/application-install.service.ts" "!isApplicationInstallAllowedByVeridian({"
exige "$SERVEUR/engine/core-modules/veridian-hub-mcp/veridian-hub-mcp.module.ts" "VeridianAppsModule,"
exige "$SERVEUR/engine/core-modules/veridian-hub-mcp/veridian-hub-mcp.module.ts" "VeridianMcpToolsModule,"
exige "$SERVEUR/engine/api/mcp/utils/get-mcp-registry-tool-annotations.util.ts" "findVeridianMcpToolAnnotations(executionRef.toolId)"
exige "$SERVEUR/engine/permissions/role-assignment/user-role.service.ts" "await assertRoleNotCarriedByHub("
# Catalogue d'instance (24/11/2026) : les drapeaux natifs listée ou préinstallée ouvrent les deux gardes.
exige "$SERVEUR/engine/core-modules/application/application-install/application-install.service.ts" "applicationRegistration: appRegistration,"
exige "$SERVEUR/engine/core-modules/logic-function/logic-function-executor/logic-function-executor.service.ts" "!(await isCatalogApplicationAllowedByVeridian("
exige "$SERVEUR/engine/core-modules/application/application-registration/application-registration.service.ts" "// Veridian : le catalogue montre nos apps"
exige "$SERVEUR/engine/core-modules/application/application-registration/application-tarball.service.ts" "isListed: existingRegistration?.isListed ?? false,"
# Suspension Veridian (CONTRAT-HUB §5.4, 24/11/2026) : suspendedAt reste NULL (le cron natif efface à 14 j),
# le nettoyeur natif est coupé, la file reporte, le rafraîchissement et les résolveurs de données refusent.
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/services/veridian-hub-suspension.service.ts" "suspendedAt: null,"
exige "$SERVEUR/engine/core-modules/user/user.resolver.ts" "async currentUser("
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/veridian-hub-sso.module.ts" "{ provide: APP_GUARD, useClass: ClosedWhenSuspendedGuard }"
exige "$SERVEUR/engine/core-entity-cache/services/core-entity-cache.service.ts" "MEMOIZER_TTL_MS = 0;"
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/services/veridian-hub-sso.service.ts" "veridianHubMemberAccessService.close("
exige "$SERVEUR/engine/core-modules/message-queue/message-queue.explorer.ts" "await postponeSuspendedWorkspaceJob("
exige "$SERVEUR/engine/core-modules/auth/token/services/renew-token.service.ts" "Veridian (CONTRAT-HUB §5.4)"
exige "$SERVEUR/engine/workspace-manager/workspace-cleaner/services/cleaner.workspace-service.ts" "if (SUSPENSION_NEVER_ERASES) {"
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/constants/suspended-workspace-handlers.constant.ts" "'AuthResolver.signIn',"
FRONT=packages/twenty-front/src
exige "$FRONT/modules/app/hooks/useCreateWorkspaceAppRouter.tsx" "<VeridianSuspendedGate>"
exige "$FRONT/modules/veridian-suspension/components/VeridianSuspendedGate.tsx" "Cet espace est suspendu."
exige "$SERVEUR/engine/core-modules/workspace/workspace.resolver.ts" "return maskPublicWorkspaceData({"
exige "$SERVEUR/engine/core-modules/user-session/utils/apply-credentialed-cors.util.ts" "isVeridianStrictCors() ? false : '*'"
exige "$SERVEUR/engine/api/graphql/graphql-config/graphql-config.service.ts" "cors: false,"
exige "$SERVEUR/engine/api/graphql/metadata.module-factory.ts" "cors: false,"
exige "$SERVEUR/engine/api/graphql/admin-panel.module-factory.ts" "cors: false,"
exige "$SERVEUR/filters/unhandled-exception.filter.ts" "!isVeridianStrictCors() &&"
exige "$FRONT/modules/veridian-suspension/components/VeridianSuspendedGate.tsx" "useIsWorkspaceSuspendedRefusal()"
exige "$FRONT/modules/app/hooks/useCreateWorkspaceAppRouter.tsx" "                  <MinimalMetadataGate />"
exige "$FRONT/modules/app/hooks/usePageChangeEffectNavigateLocation.ts" "jamais de redirection vers Billing"
# Ce qui rend ces drapeaux sûrs, à l'amont : l'administrateur d'instance seul les pose.
exige "$SERVEUR/engine/core-modules/application/application-registration/application-registration.service.ts" "await this.applyUpdate({ id, update });"
exige "$SERVEUR/engine/metadata-modules/ai/ai-models/utils/build-ai-telemetry.util.ts" "headers: encoderContexteIa({ ...identifiers, initiative }),"
exige "$SERVEUR/engine/metadata-modules/ai/ai-models/services/sdk-provider-factory.service.ts" "const instance = this.withVeridianIdentity("
# « Connecter Claude » (VER-278, CONTRAT-HUB §5.24.2) : la marque et le parcours du Hub, jamais un lien local.
exige "$FRONT/modules/ai/components/AiChatConnectClaudeMessage.tsx" 'data-veridian-ia="connecter-claude"'
exige "$FRONT/modules/veridian-ia/components/VeridianIaNavigationItem.tsx" 'data-veridian-ia="connecter-claude"'
exige "$FRONT/modules/ai/components/AiChatErrorRenderer.tsx" "AiChatErrorCode.PAS_DE_BRANCHEMENT"
# Réglages « MCP et intégrations » (lot de la parente) : libellé unique, « Connecter Claude » compté par le parcours.
exige "$FRONT/modules/settings/hooks/useSettingsNavigationItems.tsx" 'label: t`MCP et intégrations`'
exige "$FRONT/pages/settings/veridian-ia/SettingsVeridianIa.tsx" 'title={t`MCP et intégrations`}'
exige "$FRONT/modules/veridian-ia/components/VeridianIaSetup.tsx" 'title={t`Brancher un client MCP à Veridian`}'
exige scripts/ci/parcours-staging.py 'nb_connecter = page.get_by_text("Connecter Claude", exact=True)'
exige packages/twenty-front/src/pages/auth/SignInUp.tsx "useRedirectToHubLogin();"
exige packages/twenty-front/src/modules/domain-manager/hooks/useRedirect.ts "createSingleNavigation"
exige packages/twenty-front/src/modules/ui/navigation/navigation-drawer/constants/DefaultWorkspaceLogo.ts "data:image/gif"
exige packages/twenty-front/src/modules/onboarding/constants/OnboardingNetworkPreviewPeople.ts "avatarUrl: ''"
exige packages/twenty-front/src/modules/auth/hooks/useAuth.ts "/welcome?logout=1"
# Le menu « Create Workspace » ne doit pas revenir : l'absence se garde par une présence (le commentaire du patch).
exige packages/twenty-front/src/modules/navigation/components/MultiWorkspaceDropdown/internal/MultiWorkspaceDropdownDefaultComponents.tsx "un workspace se crée au Hub seul"
if grep -q "create-new-workspace" packages/twenty-front/src/modules/navigation/components/MultiWorkspaceDropdown/internal/MultiWorkspaceDropdownDefaultComponents.tsx; then
  echo "PATCH ABSENT : le menu Create Workspace est revenu"; echec=1
fi
if grep -q "Invite user" packages/twenty-front/src/modules/navigation/components/MultiWorkspaceDropdown/internal/MultiWorkspaceDropdownDefaultComponents.tsx; then
  echo "PATCH ABSENT : le menu Invite user est revenu"; echec=1
fi
# Ce que seul le Hub décide ne s'offre pas dans l'interface.
refuse() {
  if grep -qF -- "$2" "$1"; then
    echo "PATCH ABSENT : $1 propose de nouveau « $2 »"; echec=1
  fi
}
refuse "$SERVEUR/engine/core-modules/frontend/frontend.service.ts" "Unable to load Twenty"
refuse "$SERVEUR/engine/core-modules/logic-function/logic-function-drivers/drivers/local/utils/build-local-child-process-node-flags.util.ts" "'--allow-addons'"
exige packages/twenty-front/src/pages/settings/billing/SettingsBilling.tsx "billing?.isBillingEnabled !== true"
exige "$SERVEUR/engine/core-modules/application/application-development/application-development.resolver.ts" "VeridianAppEditorGuard,"
exige "$SERVEUR/engine/core-modules/application/application-registration/application-registration.resolver.ts" "VeridianAppEditorGuard,"
exige "$SERVEUR/engine/core-modules/veridian-coupures/is-app-editor-request-allowed-by-veridian.util.ts" "VERIDIAN_APP_EDITOR_API_KEY_IDS"
# search_help_center : fermé hors des fichiers amont (VeridianHelpCenterGate), qui restent ceux de l'amont.
exige "$SERVEUR/engine/core-modules/veridian-hub-mcp/veridian-hub-mcp.module.ts" "    VeridianHelpCenterGate,"
exige "$SERVEUR/engine/core-modules/veridian-hub-mcp/services/veridian-help-center-gate.service.ts" "closeHelpCenterToolForMcp();"
refuse "$SERVEUR/engine/api/mcp/constants/mcp-excluded-tool-names.constant.ts" "search_help_center"
refuse "$SERVEUR/engine/api/mcp/services/mcp-protocol.service.ts" "MCP_EXCLUDED_TOOL_NAMES.has(name)"
refuse packages/twenty-front/src/pages/settings/members/SettingsWorkspaceMembers.tsx "SettingsWorkspaceMembersInviteTab"
refuse packages/twenty-front/src/pages/settings/profile/SettingsProfile.tsx "<DeleteAccount"
# 2FA du profil : rendue aux seuls administrateurs d'instance (Robert, 27/11/2026, emprunt natif).
exige packages/twenty-front/src/pages/settings/profile/SettingsProfile.tsx "{isInstanceAdmin && ("
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/guards/hub-only-identity.guard.ts" "!isInstanceAdmin(gqlContext.getContext()?.req?.user);"
refuse packages/twenty-front/src/modules/settings/security/components/SettingsSecurityAuthProvidersOptionsList.tsx "<TwoFactorAuthenticationSwitch"
refuse packages/twenty-front/src/modules/settings/members/components/MemberInfosTab.tsx "MemberTwoFactorAuthenticationRecoverySection"
refuse packages/twenty-front/src/pages/settings/general/SettingsGeneral.tsx "<DeleteWorkspace"
refuse packages/twenty-front/src/modules/settings/members/components/MemberInfosTab.tsx "Delete account"
refuse packages/twenty-front/src/modules/settings/security/components/SettingsSecurityAuthProvidersOptionsList.tsx "Invite by Link"
exige "$SERVEUR/engine/core-modules/getting-started/services/getting-started.service.ts" "stepActionKey !== GettingStartedStepActionKey.INVITE_TEAM"
exige packages/twenty-front/src/modules/settings/members/components/MemberNameFields.tsx "disabled"
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/services/veridian-hub-sso.service.ts" "editableProfileFields: ['profilePicture']"
exige packages/twenty-front/src/utils/i18n/dynamicActivate.ts "replaceBrandInMessages(messages)"
exige packages/twenty-front/src/modules/activities/timeline-activities/utils/getTimelineActivityAuthorFullName.ts "return getVeridianSystemAuthorFullName(event);"
refuse packages/twenty-front/src/modules/activities/timeline-activities/utils/getTimelineActivityAuthorFullName.ts "return 'Twenty'"
exige packages/twenty-front/src/modules/activities/files/components/DocumentViewer.tsx "<VeridianAudioPreview audioName={documentName} audioUrl={documentUrl} />"
exige deploy/marque/packages/twenty-front/index.html "<title>Veridian CRM</title>"
exige deploy/marque/packages/twenty-front/public/manifest.json '"name": "Veridian CRM"'
exige .github/workflows/veridian-crm-ci.yaml "      - run: bash scripts/ci/poser-marque.sh"
exige packages/twenty-front/src/modules/navigation/components/SettingsNavigationDrawerContent.tsx "Basé sur Twenty, AGPL"
exige packages/twenty-front/src/modules/navigation/components/SettingsNavigationDrawerContent.tsx "github.com/Christ-Roy/veridian-crm-source"
exige "$SERVEUR/engine/core-modules/auth/auth.module.ts" "SignInUpService,
  ],"

# Aucun fournisseur IA : le drapeau AI se refuse aux deux points de calcul, l'interface n'offre que MCP.
exige "$SERVEUR/engine/permissions/role/utils/build-is-permission-flag-granted.util.ts" "!isPermissionFlagDisabledByVeridian(permissionFlag)"
exige "$SERVEUR/engine/metadata-modules/flat-role/utils/is-permission-flag-granted-to-flat-role.util.ts" "!isPermissionFlagDisabledByVeridian(permissionFlag)"
exige packages/twenty-front/src/pages/settings/ai/SettingsAI.tsx "getSettingsAiTabs(isInboxEnabled, canReadSystemPrompts)"
exige packages/twenty-front/src/modules/side-panel/pages/workflow/action/components/SidePanelWorkflowSelectAction.tsx "skip: !hasAiPermission"
refuse packages/twenty-front/src/modules/settings/mcp/utils/buildMcpSetupCategories.tsx "chatGptTwentyAppUrl"
exige packages/twenty-front/src/modules/settings/mcp/utils/buildMcpSetupCategories.tsx "chatgpt.com/#settings/Connectors"
# L'IA ne s'allume que derrière le seul fournisseur « veridian » avec identité signée (VER-203), jamais un tiers.
# Repris de l'amont (8f367e0f62) : une session d'emprunt ne fabrique aucun jeton qui lui survit.
exige packages/twenty-server/src/engine/core-modules/api-key/constants/api-key-role-write-access-policy.constant.ts "impersonated: false"
exige packages/twenty-server/src/engine/core-modules/impersonation/impersonation.resolver.ts "playground: false"
[ "$(grep -cF "impersonated: false" packages/twenty-server/src/engine/core-modules/auth/auth.resolver.ts)" -ge 3 ] || { echo "PATCH ABSENT : auth.resolver.ts laisse une session d'emprunt fabriquer un jeton"; echec=1; }
# Veridian (26/11/2026) : ni webhook, ni clé ranimée ou prolongée, ni app OAuth ou secret pendant un emprunt.
exige packages/twenty-server/src/engine/metadata-modules/webhook/constants/webhook-write-access-policy.constant.ts "impersonated: false"
exige packages/twenty-server/src/engine/core-modules/api-key/constants/api-key-write-access-policy.constant.ts "impersonated: false"
[ "$(grep -cF "impersonated: false" packages/twenty-server/src/engine/core-modules/application/application-registration/application-registration.resolver.ts)" -ge 2 ] || { echo "PATCH ABSENT : une session d'emprunt écrit une app OAuth ou son secret"; echec=1; }
for job in deploy/crm-staging.nomad.hcl deploy/crm-prod.nomad.hcl; do
  if ! grep -q "^VERIDIAN_AI_DISABLED=true$" "$job"; then
    # entre apostrophes : le format d'environnement de Nomad mange les guillemets d'un JSON nu (staging, 23/11)
    exige "$job" "AI_PROVIDERS='{\"veridian\":{\"npm\":\"@ai-sdk/openai-compatible\""
    exige "$job" "VERIDIAN_IA_IDENTITE_SECRET={{ .secret }}"
    exige "$job" '"apiKey":"{{ .cle_instance }}"'
    if grep -qE "^(OPENAI|ANTHROPIC|GOOGLE|XAI|GROQ|MISTRAL|TYPESAFE_AI)_API_KEY=" "$job"; then
      echo "PATCH ABSENT : $job allume l'IA avec une clé de fournisseur tiers"; echec=1
    fi
  fi
done

# Le plan vient du Hub (CONTRAT-BILLING v2 §3) : la route existe et ne limite rien.
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts" "@Post('api/tenants/update-plan')"

# Menus morts retirés (parente, 08/11/2026) : e-mailing de Twenty, console sans ClickHouse, code client.
exige packages/twenty-front/src/modules/navigation-menu-item/common/utils/filterAndSortNavigationMenuItems.ts "VERIDIAN_HIDDEN_OBJECT_NAMES"
exige packages/twenty-front/src/modules/navigation-menu-item/display/folder/hooks/useNavigationMenuItemsByFolder.ts "itemsInFolder.length > 0 && sortedItems.length === 0"
exige packages/twenty-front/src/modules/log-console/hooks/useIsLogConsoleAllowed.ts "&& isClickHouseConfigured"
exige packages/twenty-front/src/modules/side-panel/pages/workflow/action/components/SidePanelWorkflowSelectAction.tsx "if (type === 'CODE')"
exige "$SERVEUR/modules/workflow/workflow-builder/workflow-version-step/workflow-version-step-operations.workspace-service.ts" "isWorkflowActionDisabledByVeridian(type)"
exige "$SERVEUR/engine/metadata-modules/webhook/jobs/call-webhook-jobs.job.ts" "this.permissionsService.findReadableEvents({"
exige "$SERVEUR/engine/core-modules/frontend/frontend.service.ts" "applyVeridianCsp(response, html, this.frontPath)"
exige packages/twenty-front/vite.config.ts "veridianCspPlugin(),"
exige deploy/marque/packages/twenty-front/index.html 'id="veridian-zod-config">globalThis.__zod_globalConfig'
exige packages/twenty-front-component-renderer/src/remote/worker/remote-worker.ts "import '@/remote/worker/veridianZodJitless';"
exige "$SERVEUR/engine/core-modules/veridian/veridian.module.ts" "VeridianCspModule,"
exige "$SERVEUR/engine/core-modules/veridian-hub-sso/controllers/veridian-hub-sso.controller.ts" "SIGN_IN_PAGE_CONTENT_SECURITY_POLICY)"
for job in deploy/crm-staging.nomad.hcl deploy/crm-prod.nomad.hcl; do exige "$job" "IS_CONFIG_VARIABLES_IN_DB_ENABLED=false"; done
for job in deploy/crm-staging.nomad.hcl deploy/crm-prod.nomad.hcl; do exige "$job" "VERIDIAN_APP_INSTALL_ALLOW="; done

# Un workflow invalide échoue sans job ni message utile : on le voit ici, avant le push.
if python3 -c "import yaml" 2>/dev/null; then
  python3 -c "import sys,yaml; [yaml.safe_load(open(f)) for f in sys.argv[1:]]" .github/workflows/*.y*ml 2>/dev/null \
    || { echo "WORKFLOW INVALIDE : .github/workflows"; echec=1; }
fi

# Veridian (29/11/2026) : l'interface servie ne porte aucune chaîne commerciale Enterprise ni verrou (lot 1).
bash scripts/ci/interface-sans-commerce.sh || { echo "PATCH ABSENT : l'interface propose de nouveau une offre ou un verrou"; echec=1; }

if [ "${1:-}" = "--statique" ]; then
  exit "$echec"
fi

cd packages/twenty-server || exit 2
npx jest --config jest.config.mjs --testPathPattern '\.veridian\.spec\.ts$' --passWithNoTests=false
code=$?
[ "$code" -eq 0 ] || echec=1
exit "$echec"
