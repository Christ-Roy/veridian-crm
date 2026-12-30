#!/bin/bash
# appel.sh <numéro> <secondes> <capture> : appel entrant simulé, décroché, raccroché
cd "$(dirname "$0")"; ./s 'dumpsys telephony.registry | grep -m1 -oE "mVoiceRegState=[0-9]\([A-Z_]+\)"'; ./emu gsm call $1; sleep 5; [ -n "$3" ] && ./cap $3-sonne; ./emu gsm accept $1; sleep $2; ./emu gsm cancel $1; echo "$(date +%T) appel fini"
