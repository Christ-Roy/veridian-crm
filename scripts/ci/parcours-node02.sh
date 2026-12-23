#!/usr/bin/env bash
# Chemin standard du parcours de prod (parente, 10/11/2026) : Chromium sur node02, le bastion étant saturé.
# Le venv est créé s'il manque (Playwright Python seul : Chromium et ses dépendances système sont déjà sur node02).
# Usage : parcours-node02.sh <dossier-local> [secondes-avant-SIGTERM]
# Codes : celui du parcours (0 vrai, 1 faux, 2 non abouti) ; 2 aussi si node02 ou le Hub sont injoignables.
#
# Entrée (23/12/2026, parente) :
#   prod    : OIDC. Compte d'épreuve e2e-parcours-<horodatage>@test.veridian.site créé MARQUÉ par le Hub
#             (users:create --adresse-de-test-prouvee), espace CRM ouvert (app-access), lien d'emprunt du Hub
#             (impersonate : jeton courant, aucune sonnerie du coffre pour un compte marqué), retiré quoi qu'il arrive
#             (delete-tenant). Le lien passe par stdin, jamais en argument ni dans un fichier copié.
#   staging : rebond HMAC signé, secret de staging par stdin (le parcours crée et retire son compte).
set -u
D=${1:?dossier de sortie}; ARRET=${2:-0}
CIBLE=${PARCOURS_CIBLE:-prod}; NB=${PARCOURS_NB:-1}
case "$CIBLE" in
  prod)    URL=https://crm.app.veridian.site;     ETAT=allumee ;;
  staging) URL=https://crm.staging.veridian.site; SECRET_VAR=CRM_HUB_API_SECRET_STAGING; ETAT=coupee ;;
  *) echo "cible inconnue « $CIBLE » (prod|staging)"; exit 2 ;;
esac
mkdir -p "$D"
PLAYWRIGHT_VERSION=1.62.0
VENV='$HOME/.cache/veridian-parcours-venv'

ssh -o ConnectTimeout=10 node02 "
  [ -x $VENV/bin/python ] || python3 -m venv $VENV
  $VENV/bin/python -c 'import playwright' 2>/dev/null || nice -n 19 $VENV/bin/pip install -q playwright==$PLAYWRIGHT_VERSION
" > "$D/preparation.txt" 2>&1 || { echo "node02 injoignable ou venv impossible : $D/preparation.txt"; exit 2; }
scp -q "$(dirname "$0")/parcours-staging.py" node02:/tmp/parcours-staging.py || exit 2

lancer() {  # $1 = variables d'environnement du parcours ; stdin = secret ou lien
  ssh -o ConnectTimeout=10 node02 "
    rm -rf /tmp/parcours-out; mkdir -p /tmp/parcours-out
    $1 nice -n 10 $VENV/bin/python -u /tmp/parcours-staging.py $URL /tmp/parcours-out $NB $ETAT &
    P=\$!
    if [ $ARRET -gt 0 ]; then sleep $ARRET; kill -TERM \$P; fi
    wait \$P; echo code=\$?" > "$D/sortie.txt" 2>&1
  scp -q 'node02:/tmp/parcours-out/*.png' "$D/" 2>/dev/null || true
}

if [ "$CIBLE" = prod ]; then
  EMAIL="e2e-parcours-$(date +%Y%m%d%H%M%S)@test.veridian.site"
  retirer() {
    hub delete-tenant "$EMAIL" --confirm --motif "parcours de prod du CRM" > "$D/retrait.txt" 2>&1
    # Contrôle d'absence sur la liste entière des locataires : ni ce compte, ni un e2e-parcours-* d'un passage tué.
    restes=$(hub tenants 2>/dev/null | python3 -c '
import json, sys
t = sys.stdin.read()
print(" ".join(x["email"] for x in json.loads(t[t.index("{"):])["tenants"] if (x.get("email") or "").startswith("e2e-parcours-")))' 2>/dev/null) \
      || { echo "ECHEC liste des locataires illisible, retrait non prouvé"; echo code=2 >> "$D/sortie.txt"; return; }
    if [ -z "$restes" ]; then echo "OK    compte d'épreuve retiré, aucun e2e-parcours-* restant"
    else echo "ECHEC comptes d'épreuve restants : $restes"; echo code=1 >> "$D/sortie.txt"; fi
  }
  trap retirer EXIT
  hub users:create "$EMAIL" --name "Parcours prod" --adresse-de-test-prouvee > "$D/creation.txt" 2>&1 \
    || { echo "NON ABOUTI : création du compte d'épreuve refusée ($D/creation.txt)"; exit 2; }
  hub app-access "$EMAIL" --app twenty --enabled true > "$D/acces.txt" 2>&1 \
    || { echo "NON ABOUTI : espace CRM non ouvert ($D/acces.txt)"; exit 2; }
  LIEN=$(hub impersonate "$EMAIL" 2>"$D/emprunt.err" | python3 -c '
import json, sys
t = sys.stdin.read()
print((json.loads(t[t.index("{"):]).get("links") or {}).get("crm") or "")' 2>>"$D/emprunt.err")
  grep -q 'empreinte' "$D/emprunt.err" && echo "ECHEC l'emprunt a demandé l'empreinte de Robert (sonnerie)"
  [ -n "$LIEN" ] || { echo "NON ABOUTI : aucun lien d'emprunt CRM ($D/emprunt.err)"; exit 2; }
  printf '%s\n' "$LIEN" | lancer "IFS= read -r PARCOURS_LIEN; export PARCOURS_LIEN; PARCOURS_ENTREE=emprunt PARCOURS_EMAIL=$EMAIL"
  unset LIEN
  trap - EXIT; retirer
else
  set -a; source ~/credentials/.all-creds.env >/dev/null 2>&1; set +a
  SECRET="${!SECRET_VAR:-}"
  [ -n "$SECRET" ] || { echo "NON ABOUTI : secret du Hub introuvable ($SECRET_VAR)"; exit 2; }
  printf '%s\n' "$SECRET" | lancer 'IFS= read -r HUB_API_SECRET; export HUB_API_SECRET;'
fi
CODE=$(sed -n 's/^code=//p' "$D/sortie.txt" | tail -1)
grep -E "^ECHEC|VERDICT|NON ABOUTI" "$D/sortie.txt"
exit "${CODE:-2}"
