#!/bin/bash
# epreuve-maj.sh <code de départ> <version visée, sha10> : l'édition complète stable, reliée et sans enregistrement, passe à la version
# visée depuis l'app. Compare les réglages avant et après, puis passe un appel. Play Protect d'origine. 0 = tout tient.
cd "$(dirname "$0")"; E=${TEL_ETAT:-~/.local/share/veridian-telephonie}; export E; export KUBECONFIG=~/.kube/veridian.yaml; K=~/.local/opt/k8s/kubectl; P=site.veridian.telephonie; F=/sdcard/Android/data/$P/files
t() { for i in 1 2 3 4 5 6; do python3 ui.py "$1" && return 0; ./s 'sleep 4'; done; echo "ETAPE MANQUANTE : $1"; ./cap m-echec; python3 ui.py | cut -c1-140; exit 1; }
etat() { ./s "am broadcast -a $P.COMMANDE -n $P/.Commandes --es c etat >/dev/null; sleep 2; cat $F/etat.json"; }
if [ -z "${SUITE:-}" ]; then
# l'enregistreur coupe le débogage quand son app part, donc la liaison avec le téléphone virtuel : on l'arrête d'abord
./s 'pkill -9 -f "[s]hell.Main 28473"; sleep 2; pm uninstall site.veridian.telephonie.client; pm uninstall site.veridian.telephonie; am force-stop com.android.chrome; input keyevent 3' >/dev/null
$K -n lots exec job/telephone-virtuel -c tel -- bash -c "curl -sL -o /t/depart.apk https://github.com/Christ-Roy/veridian-crm/releases/download/telephonie-android/telephonie-crm-$1.apk && /t/sdk/platform-tools/adb -s emulator-5554 install /t/depart.apk </dev/null" | tail -1
./s "for p in READ_CALL_LOG READ_CONTACTS READ_PHONE_STATE POST_NOTIFICATIONS READ_SMS RECEIVE_SMS RECEIVE_MMS RECEIVE_WAP_PUSH; do pm grant $P android.permission.\$p 2>/dev/null; done; dumpsys deviceidle whitelist +$P >/dev/null; am start -n $P/.ConnexionActivity >/dev/null 2>&1; sleep 4"
[ -n "${DEJA_OUVERT:-}" ] || { ./s "am start -n $P/.AccueilActivity >/dev/null 2>&1; sleep 15"; t 'Réglages'; ./s 'sleep 2; for i in 1 2 3 4 5 6 7 8; do input swipe 540 2000 540 500 200; done; sleep 2'; t 'Changer de CRM'; ./s 'sleep 3'; }
fi
[ -n "${SUITE:-}" ] || ./relier.sh $P | cut -c1-140
./s 'sleep 8; for i in 1 2 3 4 5 6 7 8; do input swipe 540 700 540 2100 200; done; sleep 2'; t 'Envoyer au CRM'; ./s 'sleep 2'; t 'À partir de maintenant'; ./s 'sleep 3; input keyevent 3'
etat > $E/avant.json; python3 -I -c 'import json,sys; sys.exit(0 if json.load(open(sys.argv[1]+"/avant.json"))["reglages"]["crm"] else 1)' $E || { echo "NON ABOUTI : app non reliée avant la mise à jour"; ./cap m-echec; exit 2; }; ./s "am broadcast -a $P.COMMANDE -n $P/.Commandes --es c canal --es valeur essai | tail -1; sleep 45; grep 'mise à jour' $F/journal.log | tail -n 3" | cut -c1-170
./s 'cmd statusbar expand-notifications; sleep 3'; python3 ui.py | grep -q ' Installer$' || { python3 ui.py 'Développer'; ./s 'sleep 2'; }; t 'Mise à jour de Téléphonie CRM'; ./s 'sleep 5'; ./cap m1
if python3 ui.py | grep -q ' Paramètres$'; then t 'Paramètres'; ./s 'sleep 4'; t 'Autoriser depuis cette source'; ./s 'sleep 4'; fi; t 'Mettre à jour'; ./s 'sleep 10'; ./cap m2-google; python3 ui.py | cut -c1-100 | head -3
if python3 ui.py | grep -q "Analyser l'appli"; then t "Analyser l'appli"; ./s 'sleep 20'; t 'Installer'; fi
./s "sleep 15; dumpsys package $P | grep -m1 versionName"; avant=$(./crm.sh | grep -oE 'CRM : [0-9]+' | grep -oE '[0-9]+'); etat > $E/apres.json; ./s "ps -A -o ARGS | grep -c '[s]hell.Main'"
python3 -I - $2 $E <<'PY' || exit 1
import json,sys
a,b=(json.load(open(sys.argv[2]+"/"+f)) for f in ("avant.json","apres.json")); ra,rb=a["reglages"],b["reglages"]
d={k:(ra[k],rb.get(k)) for k in ra if ra[k]!=rb.get(k)}; print("réglages d'avant qui ont changé :",d); print("nouveaux :",{k:rb[k] for k in rb if k not in ra}); print("enregistrement :",b.get("enregistrement"))
sys.exit(0 if set(d)<={"canal_maj"} and sys.argv[1] in b["version"] and "INACTIF" in b["enregistrement"] else 1)
PY
./s 'input keyevent 3'; ./appel.sh +33639980001 12 m3; ./s 'sleep 12'; ./s "am start -n $P/.AccueilActivity >/dev/null 2>&1; sleep 4"; ./cap m4-fin
./crm.sh > $E/fin.txt; cat $E/fin.txt; grep -q "CRM : $((avant+1))" $E/fin.txt && { echo "MISE A JOUR TENUE"; exit 0; }; echo "APPEL ABSENT DU CRM"; exit 1
