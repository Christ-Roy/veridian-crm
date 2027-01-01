#!/usr/bin/env bash
# interface-sans-commerce.sh (Robert, 29/11/2026) : le CRM est notre logiciel. Aucune carte de verrou Enterprise,
# aucune invitation à acheter ni renvoi vers une offre dans l'interface servie.
# Vérifie le code AGPL du front (sources .ts/.tsx, hors tests et stories) : chaîne commerciale absente, et les deux
# composants de verrou ne rendent jamais d'élément. Sortie : 0 conforme · 1 régression · 2 non abouti
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 2
FRONT=packages/twenty-front/src
[ -d "$FRONT" ] || { echo "SANS_COMMERCE NON ABOUTI : $FRONT absent"; exit 2; }

echec=0
# Ce motif n'est pas une preuve à lui seul : le contrôle positif (SSO Veridian présent) suit.
MOTIFS=(
  "Upgrade to Organization"
  "Organization feature"
  "Upgrade to access"
  "Upgrade to customize"
  "Upgrade to add more"
  "Organization key"
  "Organization subscription"
  "Organization plan"
  "Activate Organization Key"
  "Unlock premium features"
  "premium features"
  "SETTINGS_ADMIN_TABS.ORGANIZATION"
)
ROUTES="$FRONT/modules/app/components/SettingsRoutes.tsx"
[ -f "$ROUTES" ] || { echo "SANS_COMMERCE NON ABOUTI : $ROUTES absent"; exit 2; }
if grep -q "SettingsLegalDpa" "$ROUTES"; then echo "CONTRAT DE TWENTY REVENU : SettingsLegalDpa routé dans SettingsRoutes.tsx"; echec=1; fi
# Textes où Twenty parle en son nom (parente, 01/01/2027) : ses conditions, ses partenaires, ses réseaux, son contact dans nos fiches publiques.
if grep -q "SettingsPartner" "$ROUTES"; then echo "PROGRAMME PARTENAIRE DE TWENTY REVENU dans SettingsRoutes.tsx"; echec=1; fi
S_COEUR=packages/twenty-server/src/engine/core-modules
for f in "$FRONT/modules/auth/utils/getTwentyWebsiteUrl.ts" "$FRONT/modules/auth/sign-in-up/components/FooterNote.tsx" \
         "$FRONT/pages/settings/community/SettingsCommunity.tsx" "$FRONT/modules/navigation-menu-item/edit/hooks/useNavigationMenuItemAddOptions.tsx" \
         "$S_COEUR/well-known/utils/build-mcp-server-card.util.ts" "$S_COEUR/open-api/utils/base-schema.util.ts"; do
  [ -f "$f" ] || { echo "SANS_COMMERCE NON ABOUTI : $f absent"; exit 2; }
  hits=$(grep -nE "://twenty\.com|twentycrm|discord\.com|@twenty\.com|By using Twenty|com\.twenty/" "$f") && { echo "TWENTY PARLE EN SON NOM : $f"; head -3 <<<"$hits"; echec=1; }
done

for motif in "${MOTIFS[@]}"; do
  # Fichiers EE (en-tête @license Enterprise, ligne 1 à 3) : jamais ouverts ni modifiés ici, donc exclus du balayage.
  hits=""
  while IFS= read -r f; do
    head -3 "$f" | grep -q '@license Enterprise' && continue
    # Amont conservé hors route (aucun import, aucun onglet, aucune redirection) : supprimer ferait un conflit « deleted by us » à chaque sync.
    case "$f" in */EnterprisePlanModal.tsx|*/event-logs/components/SettingsLogs.tsx|*/pages/settings/enterprise/SettingsEnterprise.tsx) continue ;; esac
    hits+="$(grep -nF -- "$motif" "$f" | sed "s|^|$f:|")"$'\n'
  done < <(grep -rlF --include='*.ts' --include='*.tsx' --exclude='*.spec.ts*' --exclude='*.test.ts*' --exclude='*.stories.tsx' --exclude-dir=locales --exclude-dir=generated -- "$motif" "$FRONT")
  if [ -n "$hits" ]; then
    echo "COMMERCE REVENU : « $motif »"; head -3 <<<"$hits"; echec=1
  fi
done

# Les deux composants de verrou ne rendent rien : pas de JSX, pas de texte.
for f in "$FRONT/modules/settings/enterprise/components/OrganizationAdornment.tsx" \
         "$FRONT/modules/settings/components/SettingsEnterpriseFeatureGateCard.tsx"; do
  [ -f "$f" ] || { echo "SANS_COMMERCE NON ABOUTI : $f absent"; exit 2; }
  if grep -qE '<[A-Za-z]|t`|return \(' "$f"; then
    echo "COMMERCE REVENU : $f rend de nouveau un élément ou un texte"; echec=1
  fi
done

# Contrôle positif : la carte SSO Veridian existe et la section SSO la rend pour les espaces sans clé.
SSO="$FRONT/modules/settings/security/components/SettingsSecuritySettings.tsx"
grep -qF "<SettingsSsoVeridianHubCard />" "$SSO" || { echo "COMMERCE : la carte SSO Veridian n'est plus rendue"; echec=1; }
grep -qF "Veridian Hub sign-in" "$FRONT/modules/settings/security/components/SettingsSsoVeridianHubCard.tsx" \
  || { echo "COMMERCE : la carte SSO Veridian n'affiche plus son texte"; echec=1; }

[ "$echec" -eq 0 ] && echo "SANS_COMMERCE OK" || echo "SANS_COMMERCE ROUGE"
exit "$echec"
