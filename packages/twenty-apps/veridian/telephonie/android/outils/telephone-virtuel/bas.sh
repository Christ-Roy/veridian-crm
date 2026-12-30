#!/bin/bash
# bas.sh [n] : fait défiler l'écran jusqu'en bas
cd "$(dirname "$0")"; ./s "for i in $(seq -s ' ' 1 ${1:-8}); do input swipe 540 2000 540 500 200; done; sleep 2"
