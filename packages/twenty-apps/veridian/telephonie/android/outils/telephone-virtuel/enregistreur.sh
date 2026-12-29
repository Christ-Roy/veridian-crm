#!/bin/bash
# enregistreur.sh <préfixe> : app reliée et envoi actif, déroule la mise en route de l'enregistreur jusqu'à « Enregistrement prêt », puis un
# appel. 0 = appel au CRM avec son fichier.
cd "$(dirname "$0")"; X=$1; Q=site.veridian.telephonie.client; F=/sdcard/Android/data/$Q/files
t() { for i in 1 2 3 4 5; do python3 ui.py "$1" && return 0; ./s 'sleep 3'; done; echo "ETAPE MANQUANTE : $1"; ./cap $X-echec; python3 ui.py | cut -c1-140; exit 1; }
activer() { L=$(python3 ui.py | awk -v n="$1" '$0 ~ n {v=1} v && / Activer$/ {print $1,$2; exit}'); [ -n "$L" ] && ./s "input tap $L; sleep 4"; }
./s "am start -n $Q/site.veridian.telephonie.AccueilActivity >/dev/null 2>&1; sleep 4"; t 'Réglages'; ./s 'sleep 2'; ./bas.sh; t 'Refaire la mise en route'; ./s 'sleep 3'
python3 ui.py | grep -A1 'Fichiers des enregistrements' | grep -q 'À faire' && { activer 'Fichiers des enregistrements'; t "Autoriser l'accès"; ./s 'sleep 2; input keyevent 4; sleep 3'; }
activer 'Enregistreur des appels'; t 'Commencer'; ./s 'sleep 3'; ./cap $X-1-etape
if [ "$(./s 'settings get global development_settings_enabled')" != 1 ]; then # étape 1 ; la page « À propos » a une horloge qui empêche de lire l'écran
  t 'Ouvrir À propos'; ./s 'sleep 3'; ./bas.sh 4; ./s 'for i in 1 2 3 4 5 6 7; do input tap 270 2215; done; sleep 2'; ./icone.sh $Q; python3 ui.py | cut -c1-80 | head -2; fi
if [ "$(./s 'settings get global adb_wifi_enabled')" != 1 ]; then # étape 2
  t 'Ouvrir les options pour'; ./s 'sleep 4'; L=$(python3 ui.py | awk '$1>900 && /Débogage sans fil$/ {print $1,$2; exit}'); ./s "input tap $L; sleep 3"; t 'Toujours autoriser sur ce réseau'; ./s 'sleep 1'; t 'Autoriser'; ./s 'sleep 3'; ./icone.sh $Q; python3 ui.py | cut -c1-80 | head -2; fi
./cap $X-1b-code
t 'Ouvrir les options pour'; ./s 'sleep 4'; ./code.sh $X | grep -E "déplié|lu|introuvable|touché"; ./s 'sleep 6'; ./icone.sh $Q; python3 ui.py | cut -c1-80 | head -3; ./cap $X-2-pret
python3 ui.py | grep -q 'Enregistrement prêt' || { echo "ENREGISTREUR PAS PRET"; exit 1; }
t 'Terminer'; ./s 'input keyevent 3'; ./appel.sh +33639980001 16 $X-3; ./s "sleep 40; grep -E 'enregistrement écrit|créés|porté' $F/journal.log | tail -n 3" | cut -c1-120; ./crm.sh | sed -n 1,3p
