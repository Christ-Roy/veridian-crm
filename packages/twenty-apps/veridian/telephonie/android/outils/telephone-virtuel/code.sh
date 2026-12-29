#!/bin/bash
# code.sh <préfixe> : des options pour les développeurs jusqu'au code tapé
cd "$(dirname "$0")"; L=$(python3 ui.py | grep -E ' Débogage sans fil$' | head -1 | cut -d' ' -f1,2); ./s "input tap $L; sleep 3"; python3 ui.py "code d'association"; ./s 'sleep 3'; ./associer.sh $1
