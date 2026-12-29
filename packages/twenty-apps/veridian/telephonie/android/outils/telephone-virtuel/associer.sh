#!/bin/bash
# associer.sh : dialogue d'association ouvert, tape le code affiché dans la notification de l'app (« Taper le code »). Le code n'est jamais écrit.
cd "$(dirname "$0")"; U=$(python3 ui.py); C=$(echo "$U" | grep -oE ' [0-9]{6}$' | tr -d ' ' | head -1); [ ${#C} = 6 ] || { echo "code non lu"; echo "$U" | cut -c1-120; exit 1; }; echo "code lu (6 chiffres)"; ./cap ${1:-a}-code
./s 'cmd statusbar expand-notifications; sleep 3'; python3 ui.py | cut -c1-140 | grep -vE '^[0-9]+ [0-9]+ [0-9 ]+$' | sed -n 5,24p; ./cap ${1:-a}-volet
for i in 1 2 3; do python3 ui.py | grep -qi ' Taper le code$' && break; L=$(python3 ui.py | grep ' Développer$' | head -1 | cut -d' ' -f1,2); ./s "input tap $L; sleep 2"; echo "déplié $i"; done; ./cap ${1:-a}-deplie
L=$(python3 ui.py | grep -i ' Taper le code$' | head -1 | cut -d' ' -f1,2); [ -n "$L" ] || { echo "« Taper le code » introuvable"; exit 1; }; ./s "input tap $L"
./s "sleep 2; input text $C; sleep 1"; ./cap ${1:-a}-saisie; ./s 'input keyevent 66; sleep 1'; python3 ui.py 'Envoyer'; ./s 'sleep 14'; ./cap ${1:-a}-resultat; ./s 'cmd statusbar collapse'
