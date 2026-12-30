#!/usr/bin/env bash
# Prod : un compte d'épreuve ouvre une fiche, clique « Relier une boîte Gmail » et arrive sur l'écran Google dans la langue
# de son interface. Rien n'est saisi ni accepté chez Google. Le compte est retiré quoi qu'il arrive.
# Usage : preuve-ecran-google.sh <dossier-local> [fr|en]. Codes : 0 vrai, 1 faux, 2 non abouti.
set -u
D=${1:?dossier de sortie}; LANGUE=${2:-fr}
URL=https://crm.app.veridian.site
VENV='$HOME/.cache/veridian-parcours-venv'
EMAIL="e2e-parcours-$(date +%Y%m%d%H%M%S)@test.veridian.site"
mkdir -p "$D"
COOKIE=$(mktemp); chmod 600 "$COOKIE"
retirer() {
  rm -f "$COOKIE"
  hub delete-tenant "$EMAIL" --confirm --motif "preuve de l'écran Google du CRM" > "$D/retrait.txt" 2>&1
  hub tenant "$EMAIL" > /dev/null 2>&1
  [ $? = 3 ] && echo "OK    compte d'épreuve retiré" || echo "ECHEC compte d'épreuve encore présent : $EMAIL"
}
ssh -o ConnectTimeout=10 node02 "$VENV/bin/python -c 'import playwright' && mkdir -p /tmp/ecran-google" \
  || { rm -f "$COOKIE"; echo "NON ABOUTI : node02 injoignable ou Playwright absent (parcours-node02.sh le pose)"; exit 2; }
scp -q "$(dirname "$0")/preuve-ecran-google.py" node02:/tmp/ecran-google/ || { rm -f "$COOKIE"; exit 2; }
trap retirer EXIT
hub users:create "$EMAIL" --name "Parcours prod" --adresse-de-test-prouvee --organisation > "$D/creation.txt" 2>&1 \
  && hub app-access "$EMAIL" --app twenty --enabled true > "$D/acces.txt" 2>&1 \
  && hub session-epreuve "$EMAIL" --cookie-fichier "$COOKIE" > "$D/session.txt" 2>&1 \
  || { echo "NON ABOUTI : compte d'épreuve impossible ($D)"; exit 2; }
python3 -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1]))))' "$COOKIE" \
  | ssh -o ConnectTimeout=10 node02 "nice -n 10 $VENV/bin/python -u /tmp/ecran-google/preuve-ecran-google.py $URL /tmp/ecran-google $LANGUE" 2>&1 | tee "$D/sortie.txt"
CODE=${PIPESTATUS[1]}
scp -q 'node02:/tmp/ecran-google/*.png' "$D/" 2>/dev/null
ssh node02 'rm -rf /tmp/ecran-google'
exit "$([ "$CODE" -le 2 ] && echo "$CODE" || echo 2)"
