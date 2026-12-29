#!/bin/bash
cd "$(dirname "$0")"; Q=site.veridian.telephonie.client
python3 ui.py 'Réglages'; ./s 'sleep 2'; ./bas.sh; python3 ui.py 'Refaire la mise en route'; ./s 'sleep 3'
L=$(python3 ui.py | grep ' Activer$' | tail -1 | cut -d' ' -f1,2); ./s "input tap $L; sleep 3"; python3 ui.py 'Commencer'; ./s 'sleep 2'
python3 ui.py 'Ouvrir À propos'; ./s 'sleep 4'; ./bas.sh 4; L=$(python3 ui.py | grep -i 'Numéro de build' | head -1 | cut -d' ' -f1,2); echo "build à $L"; ./cap q1-apropos
./s "for i in 1 2 3 4 5 6 7; do input tap $L; done; sleep 3; settings get global development_settings_enabled"; ./icone.sh $Q; python3 ui.py | cut -c1-160 | head -9; ./cap q2
