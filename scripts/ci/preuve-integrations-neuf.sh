#!/usr/bin/env bash
# Prod : un client neuf (plan maximum) a ses intégrations dès la naissance de son espace (Robert, 01/01/2027). Le compte est créé
# par le Hub, ses apps ouvertes, puis un vrai navigateur crée une clé d'API, s'en sert, ouvre une liste Mail et cherche dans
# Prospection depuis le CRM. Aucun mail ne part. Le compte est retiré quoi qu'il arrive.
# Usage : preuve-integrations-neuf.sh <dossier-local> [--sans-ouvrir]   (--sans-ouvrir : ce que la création seule donne)
#         PARCOURS=cles : la page « Clés API » du Hub à la place, sans ouvrir Mail ni Prospection (aucune base créée chez eux)
#         PARCOURS=cles-et-liens : la même, apps ouvertes, et ses liens vers les clés de Mail et d'Analytics
#         PARCOURS=liens : les écrans de clés de Mail et d'Analytics, ouverts par l'administrateur d'un espace neuf
# Codes : 0 vrai, 1 faux, 2 non abouti.
set -u
D=${1:?dossier de sortie}; OUVRIR=${2:-}
URL=https://crm.app.veridian.site
VOISIN=${VOISIN:-}        # PARCOURS=cles* : sous-domaine d'un espace de test, pour l'étanchéité
NOEUD=${NOEUD:-node02}   # NOEUD=rise quand node02 est saturé
PARCOURS=${PARCOURS:-integrations}; OPTIONS=
case "$PARCOURS" in integrations) SCRIPT=preuve-integrations-neuf.py ;; cles) SCRIPT=preuve-page-cles-hub.py; OUVRIR=--sans-ouvrir ;; cles-et-liens) SCRIPT=preuve-page-cles-hub.py; OPTIONS=--liens ;; liens) SCRIPT=preuve-liens-cles.py ;; *) echo "PARCOURS inconnu : $PARCOURS"; exit 2 ;; esac
case "$PARCOURS" in cles*) [[ "$VOISIN" =~ ^[a-z0-9-]+$ ]] || { echo "NON ABOUTI : VOISIN=<sous-domaine d un espace de test> attendu"; exit 2; } ;; esac
VENV='$HOME/.cache/veridian-parcours-venv'
EMAIL="e2e-integrations-$(date +%Y%m%d%H%M%S)@test.veridian.site"
ATTENDUES="prospection>crm prospection>notifuse crm>notifuse crm>prospection"
mkdir -p "$D"
COOKIE=$(mktemp); chmod 600 "$COOKIE"
retirer() {
  rm -f "$COOKIE"
  hub delete-tenant "$EMAIL" --confirm --motif "preuve des intégrations d'un espace neuf" > "$D/retrait.txt" 2>&1
  hub tenant "$EMAIL" > /dev/null 2>&1
  [ $? = 3 ] && echo "OK    compte d'épreuve retiré" || echo "ECHEC compte d'épreuve encore présent : $EMAIL"
}
ssh -o ConnectTimeout=10 "$NOEUD" "$VENV/bin/python -c 'import playwright' && mkdir -p /tmp/integrations-neuf" \
  || { rm -f "$COOKIE"; echo "NON ABOUTI : $NOEUD injoignable ou Playwright absent (parcours-node02.sh le pose)"; exit 2; }
scp -q "$(dirname "$0")/$SCRIPT" "$NOEUD":/tmp/integrations-neuf/ || { rm -f "$COOKIE"; exit 2; }
trap retirer EXIT
hub users:create "$EMAIL" --name "Essai Intégrations" --max --organisation --adresse-de-test-prouvee > "$D/creation.json" 2>&1 \
  && hub app-access "$EMAIL" --app twenty --enabled true > "$D/acces.txt" 2>&1 \
  || { echo "NON ABOUTI : compte d'épreuve impossible ($D)"; exit 2; }
TENANT=$(jq -r '.organisation.tenant_id // empty' "$D/creation.json")
[ -n "$TENANT" ] || { echo "NON ABOUTI : organisation absente ($D/creation.json)"; exit 2; }
if [ "$OUVRIR" != "--sans-ouvrir" ]; then
  hub ouvrir "$TENANT" --apps notifuse,prospection,analytics > "$D/ouverture.json" 2>&1 \
    || { echo "NON ABOUTI : ouverture des apps ($D/ouverture.json)"; exit 2; }
fi
RATES=0
if [ "$PARCOURS" = integrations ]; then
  hub liaisons "$TENANT" > "$D/liaisons.json" 2>&1
  jq -e '.liaisons | length > 0' "$D/liaisons.json" > /dev/null || { echo "NON ABOUTI : liaisons illisibles"; exit 2; }
  for paire in $ATTENDUES; do
    etat=$(jq -r --arg p "$paire" '.liaisons[] | select(.paire == $p) | .etat' "$D/liaisons.json")
    [ "$etat" = allumee ] && echo "OK    liaison $paire allumée" || { echo "ECHEC liaison $paire : ${etat:-absente}"; RATES=1; }
  done
fi
hub session-epreuve "$EMAIL" --cookie-fichier "$COOKIE" > "$D/session.txt" 2>&1 || { echo "NON ABOUTI : session d'épreuve"; exit 2; }
python3 -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1]))))' "$COOKIE" \
  | ssh -o ConnectTimeout=10 "$NOEUD" "VOISIN=$VOISIN nice -n 10 $VENV/bin/python -u /tmp/integrations-neuf/$SCRIPT $URL /tmp/integrations-neuf $OPTIONS" 2>&1 | tee "$D/sortie.txt"
CODE=${PIPESTATUS[1]}
scp -q "$NOEUD:/tmp/integrations-neuf/*.png" "$D/" 2>/dev/null
ssh "$NOEUD" 'rm -rf /tmp/integrations-neuf'
[ "$CODE" = 0 ] && exit "$RATES"
exit "$([ "$CODE" -le 2 ] && echo "$CODE" || echo 2)"
