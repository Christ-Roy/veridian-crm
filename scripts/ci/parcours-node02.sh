#!/usr/bin/env bash
# Chemin standard du parcours de prod (parente, 10/11/2026) : Chromium sur node02, le bastion étant saturé.
# Le venv est créé s'il manque (Playwright Python seul : Chromium et ses dépendances système sont déjà sur node02).
# Usage : parcours-node02.sh <dossier-local> [secondes-avant-SIGTERM]
# Codes : celui du parcours (0 vrai, 1 faux, 2 non abouti) ; 2 aussi si node02 ou le Hub sont injoignables.
#
# Entrée (23/12/2026, parente) :
#   prod    : OIDC, comme un client. Compte d'épreuve e2e-parcours-<horodatage>@test.veridian.site créé MARQUÉ par le Hub
#             (users:create --adresse-de-test-prouvee --organisation), espace CRM ouvert (app-access), session
#             d'épreuve du Hub (session-epreuve : cookie, sans emprunt ni empreinte) posée dans le navigateur, qui
#             clique « Se connecter » (/oidc/auth, code + PKCE, /auth/hub/retour). Le cookie passe par stdin, son
#             fichier temporaire est effacé ; le compte est retiré quoi qu'il arrive (delete-tenant), absence prouvée.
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

# Zéro sonnerie (parente, 23/12/2026) : un passage n'emploie que la clé courante (compte e2e marqué) ; le total
# hubadmin de `ops sonneries` (demandes créées sur 24 h) ne doit pas bouger.
sonneries_hubadmin() {
  timeout 60 ops sonneries 2>/dev/null | awk '/lease hubadmin/ {print $4+$6+$8; t=1} END {if (!t) print 0}'
}
if [ "$CIBLE" = prod ]; then
  SONNERIES_AVANT=$(sonneries_hubadmin)
  EMAIL="e2e-parcours-$(date +%Y%m%d%H%M%S)@test.veridian.site"
  retirer() {
    hub delete-tenant "$EMAIL" --confirm --motif "parcours de prod du CRM" > "$D/retrait.txt" 2>&1
    # Contrôle d'absence sur la liste entière des locataires : ni ce compte, ni un e2e-parcours-* d'un passage tué.
    restes=$(hub tenants 2>/dev/null | python3 -c '
import json, sys
t = sys.stdin.read()
print(" ".join(x["email"] for x in json.loads(t[t.index("{"):])["tenants"] if (x.get("email") or "").startswith("e2e-parcours-")))' 2>/dev/null) \
      || { echo "ECHEC liste des locataires illisible, retrait non prouvé"; echo code=2 >> "$D/sortie.txt"; return; }
    hub tenant "$EMAIL" >/dev/null 2>&1; absent=$?
    [ "$absent" = 3 ] || { echo "ECHEC hub tenant $EMAIL : code $absent, 3 attendu (absent)"; echo code=1 >> "$D/sortie.txt"; }
    if [ -z "$restes" ]; then echo "OK    compte d'épreuve retiré, aucun e2e-parcours-* restant"
    else echo "ECHEC comptes d'épreuve restants : $restes"; echo code=1 >> "$D/sortie.txt"; fi
  }
  trap 'rm -f "${COOKIE:-}"; retirer' EXIT
  hub users:create "$EMAIL" --name "Parcours prod" --adresse-de-test-prouvee --organisation > "$D/creation.txt" 2>&1 \
    || { echo "NON ABOUTI : création du compte d'épreuve refusée ($D/creation.txt)"; exit 2; }
  # L'espace CRM avant le clic : une entrée OIDC directe ne le crée pas (Hub, 23/12/2026).
  hub app-access "$EMAIL" --app twenty --enabled true > "$D/acces.txt" 2>&1 \
    || { echo "NON ABOUTI : espace CRM non ouvert ($D/acces.txt)"; exit 2; }
  # Session d'épreuve (Hub cd57e4f) : vraie session, sans emprunt, 1 h ; le cookie vit le temps du passage.
  COOKIE=$(mktemp); chmod 600 "$COOKIE"
  hub session-epreuve "$EMAIL" --cookie-fichier "$COOKIE" > "$D/session.txt" 2>&1 \
    || { rm -f "$COOKIE"; echo "NON ABOUTI : session d'épreuve refusée ($D/session.txt)"; exit 2; }
  grep -q 'empreinte' "$D/session.txt" && echo "ECHEC la session d'épreuve a demandé l'empreinte de Robert (sonnerie)"
  python3 -c 'import json,sys; json.dumps(json.load(open(sys.argv[1])), separators=(",",":"))' "$COOKIE" 2>/dev/null \
    || { rm -f "$COOKIE"; echo "NON ABOUTI : cookie illisible"; exit 2; }
  python3 -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1])), separators=(",",":")))' "$COOKIE" \
    | lancer "IFS= read -r PARCOURS_COOKIE; export PARCOURS_COOKIE; PARCOURS_ENTREE=session PARCOURS_EMAIL=$EMAIL PARCOURS_SABOTAGE_MAIL=${PARCOURS_SABOTAGE_MAIL:-0}"
  rm -f "$COOKIE"
  # Naissance (23/12/2026) : l'espace neuf du compte d'épreuve naît avec « Create company… » désactivé.
  KC="${KUBECTL:-$HOME/.local/opt/k8s/kubectl}"; export KUBECONFIG=${KUBECONFIG:-$HOME/.kube/veridian.yaml}
  PG=$("$KC" -n bases get pods -l cnpg.io/cluster=pg-saas,cnpg.io/instanceRole=primary -o name 2>/dev/null | head -1)
  N=$("$KC" -n bases exec -i "${PG#pod/}" -c postgres -- \
    psql -X -q -d twenty -At -c "select string_agg(v.status::text, ',') from core.\"workflowVersion\" v join core.workflow w on w.id = v.\"coreWorkflowId\"
      join core.\"userWorkspace\" uw on uw.\"workspaceId\" = v.\"workspaceId\" join core.\"user\" u on u.id = uw.\"userId\"
      where w.name = 'Create company when adding a new person' and u.email = '$EMAIL'" 2>&1)
  case "$N" in
    DEACTIVATED) echo "OK    naissance : « Create company » désactivé dans l'espace neuf" >> "$D/sortie.txt" ;;
    *ACTIVE*) echo "ECHEC naissance : « Create company » actif dans l'espace neuf ($N)" >> "$D/sortie.txt"; echo code=1 >> "$D/sortie.txt" ;;
    *) echo "NON ABOUTI naissance : lecture impossible ($N)" >> "$D/sortie.txt" ;;
  esac
  trap - EXIT; retirer
  SONNERIES_APRES=$(sonneries_hubadmin)
  if [ -n "$SONNERIES_AVANT" ] && [ -n "$SONNERIES_APRES" ] && [ "$SONNERIES_APRES" -le "$SONNERIES_AVANT" ]; then
    echo "OK    zéro sonnerie : hubadmin $SONNERIES_AVANT avant, $SONNERIES_APRES après" | tee -a "$D/sortie.txt"
  else
    echo "ECHEC sonneries hubadmin : ${SONNERIES_AVANT:-?} avant, ${SONNERIES_APRES:-?} après" | tee -a "$D/sortie.txt"; echo code=1 >> "$D/sortie.txt"
  fi
else
  set -a; source ~/credentials/.all-creds.env >/dev/null 2>&1; set +a
  SECRET="${!SECRET_VAR:-}"
  [ -n "$SECRET" ] || { echo "NON ABOUTI : secret du Hub introuvable ($SECRET_VAR)"; exit 2; }
  printf '%s\n' "$SECRET" | lancer 'IFS= read -r HUB_API_SECRET; export HUB_API_SECRET;'
fi
CODE=$(sed -n 's/^code=//p' "$D/sortie.txt" | tail -1)
grep -E "^ECHEC|VERDICT|NON ABOUTI" "$D/sortie.txt"
exit "${CODE:-2}"
