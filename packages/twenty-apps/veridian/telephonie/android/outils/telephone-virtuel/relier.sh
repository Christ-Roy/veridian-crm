#!/bin/bash
# relier.sh <paquet> : relie l'app du téléphone virtuel à l'espace jetable ($A/jetable.nom) par la vraie page d'autorisation
cd "$(dirname "$0")"; A=${TEL_ETAT:-~/.local/share/veridian-telephonie}; P=$1; W=$(cat $A/jetable.nom); EMAIL=$(cut -d'|' -f1 $A/jetable.compte); N=${TEL_NAVIGATEUR:-node02}; scp -q autoriser.py $N:/tmp/autoriser-tel.py; trap 'rm -f $A/cookie.json $A/req.b64; ssh $N rm -f /tmp/autoriser-tel.py /tmp/autoriser.png' EXIT
U=$(python3 ui.py); echo "$U" | grep -q 'Se connecter avec Twenty' || { echo "ouvrir d'abord l'écran de connexion"; exit 1; }
[ -n "${SANS_SAISIE:-}" ] || { set -- $(echo "$U" | grep -E 'monentreprise|https://' | tail -1); ./s "input tap $1 $2; sleep 1; input text $W; sleep 1; input keyevent 4; sleep 1"; ./cap r2-adresse; }
python3 ui.py 'Se connecter avec Twenty'; ./s 'sleep 12'; ./cap r3-navigateur
L=$(./s "dumpsys activity activities | grep -oE 'dat=https://[^ ]+authorize[^ ]+' | head -1" | sed 's/^dat=//'); echo "adresse d'autorisation : ${#L} caractères"; [ ${#L} -gt 200 ] || exit 1
hub session-epreuve "$EMAIL" --cookie-fichier $A/cookie.json >/dev/null 2>&1 || { echo "session refusée"; exit 2; }
R=$({ python3 -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1])),separators=(",",":")))' $A/cookie.json; echo "$L"; } | ssh $N 'nice -n 10 $HOME/.cache/veridian-parcours-venv/bin/python -u /tmp/autoriser-tel.py' 2> $A/autoriser.err)
cut -c1-300 $A/autoriser.err; echo "retour : ${#R} caractères"; scp -q $N:/tmp/autoriser.png $A/captures/r4-autoriser.png; [ ${#R} -gt 40 ] || exit 1
PORT=$(sed -E 's#^http://[^:]+:([0-9]+)/.*#\1#' <<<"$R"); CH=$(sed -E 's#^http://[^/]+##' <<<"$R")
printf 'GET %s HTTP/1.1\r\nHost: 127.0.0.1:%s\r\nConnection: close\r\n\r\n' "$CH" "$PORT" | base64 -w0 > $A/req.b64
./s "echo $(cat $A/req.b64) | base64 -d | (cat; sleep 12) | toybox nc 127.0.0.1 $PORT | head -1" | cut -c1-80
./s "sleep 20; am start -n $P/site.veridian.telephonie.AccueilActivity >/dev/null 2>&1; sleep 4"; python3 ui.py | cut -c1-120 | head -14; ./cap r5-relie
