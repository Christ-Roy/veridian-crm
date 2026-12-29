#!/bin/bash
# icone.sh <paquet> : revient dans l'app comme en touchant son icône (la tâche garde l'écran où elle était)
cd "$(dirname "$0")"; ./s "am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n $1/site.veridian.telephonie.AccueilActivity >/dev/null 2>&1; sleep 3; dumpsys window | grep mCurrentFocus"
