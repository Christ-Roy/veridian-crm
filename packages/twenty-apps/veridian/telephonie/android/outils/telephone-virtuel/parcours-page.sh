#!/bin/bash
# parcours-page.sh <adresse de la page, ou d'un .apk d'essai> <préfixe de capture> : un client installe l'app depuis la page, la relie à l'espace jetable,
# active l'envoi et reçoit un appel. Play Protect d'origine, aucun adb install. Sort en 0 si l'appel est au CRM, 1 si une étape manque.
cd "$(dirname "$0")"; E=${TEL_ETAT:-~/.local/share/veridian-telephonie}; U=$1; X=$2; Q=site.veridian.telephonie.client
t() { for i in 1 2 3 4 5 6; do python3 ui.py "$1" && return 0; ./s 'sleep 4'; done; echo "ETAPE MANQUANTE : $1"; ./cap $X-echec; python3 ui.py | cut -c1-140; exit 1; }
avant=$(./crm.sh | grep -oE 'CRM : [0-9]+' | grep -oE '[0-9]+')
./s 'input keyevent 4; input keyevent 4; input keyevent 3; sleep 2'
for i in 1 2 3 4 5 6; do ./s "am start -a android.intent.action.VIEW -d $U -p com.android.chrome >/dev/null 2>&1; sleep 12; dumpsys window | grep mCurrentFocus" | grep -q com.android.chrome && break; done
python3 ui.py 'Non, merci' && ./s 'sleep 3'; python3 ui.py 'Refuser' || { ./s 'dumpsys window | grep mCurrentFocus' | grep -q com.android.chrome && ./s 'input tap 644 2285'; }; ./s 'sleep 3'; ./cap $X-01-page
case $U in *.apk) ;; *) t "Télécharger l'application"; ./s 'sleep 5';; esac; t 'Télécharger quand même'; ./s 'sleep 14'
python3 ui.py 'Personnaliser et contrôler' || t "Plus d'options"; ./s 'sleep 2'; t 'Téléchargements'; ./s 'sleep 3'; t 'telephonie-crm'; ./s 'sleep 4'
t 'Paramètres'; ./s 'sleep 4'; t 'Autoriser depuis cette source'; ./s 'sleep 4'; t 'Installer'; ./s 'sleep 9'; ./cap $X-02-google
python3 ui.py | cut -c1-120 | sed -n 1,4p
if python3 ui.py | grep -q "Analyser l'appli"; then t "Analyser l'appli"; ./s 'sleep 20'; ./cap $X-03-verdict; t 'Installer'; fi
./s "sleep 12; pm list packages $Q; dumpsys package $Q | grep -m1 versionName"; t 'Ouvrir'; ./s 'sleep 5'
t 'Accorder les autorisations'; ./s 'sleep 3'; for i in 1 2 3 4 5; do python3 ui.py | grep -qE ' Autoriser$' || break; t 'Autoriser'; ./s 'sleep 3'; done
t "Laisser l'app active"; ./s 'sleep 3'; t 'Autoriser'; ./s 'sleep 3'; t 'Se connecter à Twenty'; ./s 'sleep 3; am force-stop com.android.chrome'
./relier.sh $Q | cut -c1-160; ./s "am start -n $Q/site.veridian.telephonie.AccueilActivity >/dev/null 2>&1; sleep 4"; ./cap $X-04-relie
t "Commencer l'envoi"; ./s 'sleep 3'; t 'À partir de maintenant'; ./s 'sleep 3; input keyevent 4; sleep 2; input keyevent 3'
./appel.sh +33639980001 13 $X-05; ./s 'sleep 12'; ./s "am start -n $Q/site.veridian.telephonie.AccueilActivity >/dev/null 2>&1; sleep 4"; ./cap $X-06-fin
./crm.sh > $E/fin.txt; cat $E/fin.txt; grep -q "CRM : $((avant+1))" $E/fin.txt && { echo "PARCOURS CLIENT COMPLET"; exit 0; }; echo "APPEL ABSENT DU CRM"; exit 1
