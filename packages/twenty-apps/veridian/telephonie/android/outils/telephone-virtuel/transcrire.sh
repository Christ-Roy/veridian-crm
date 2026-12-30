#!/bin/bash
# transcrire.sh : active « Transcrire les appels enregistrés » dans les Réglages, comme un client
cd "$(dirname "$0")"; ./icone.sh site.veridian.telephonie.client; for x in 1 2 3; do python3 ui.py | grep -q ' Réglages$' && break; ./s 'input keyevent 4; sleep 2'; done
python3 ui.py 'Réglages'; ./s 'sleep 2'; for i in 1 2 3 4 5 6; do python3 ui.py | grep -q 'Transcrire les appels' && break; ./s 'input swipe 540 1900 540 900 300; sleep 1'; done
python3 ui.py 'Transcrire les appels enregistrés'; ./s 'sleep 4'; python3 ui.py | cut -c1-190; ./cap t0
