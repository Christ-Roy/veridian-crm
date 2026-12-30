#!/bin/bash
cd "$(dirname "$0")"; F=/sdcard/Android/data/site.veridian.telephonie.client/files; D=$(date +%s)
for i in $(seq 1 60); do L=$(./s "grep -E 'modèle|transcri' $F/journal.log | tail -n 2; du -sm $F/modeles; dumpsys battery | grep -m1 'AC powered'"); echo "$(( $(date +%s)-D )) s : $(echo "$L" | cut -c1-140 | tr '\n' '|')"; echo "$L" | grep -qE 'modèle : (prêt|vérifié|installé|téléchargé|échec)|prête \(|aucune parole' && exit 0; sleep 20; done; exit 2
