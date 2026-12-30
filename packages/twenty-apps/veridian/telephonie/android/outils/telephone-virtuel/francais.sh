#!/bin/bash
# francais.sh : passe le téléphone virtuel en français par les réglages, et évite l'accueil de Chrome
cd "$(dirname "$0")"
./s 'svc power stayon true; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; echo "_ --disable-fre --no-first-run --no-default-browser-check" > /data/local/tmp/chrome-command-line; am set-debug-app --persistent com.android.chrome; am start -a android.settings.LOCALE_SETTINGS >/dev/null 2>&1; sleep 5'
python3 ui.py 'Add a language'; ./s 'sleep 3'; python3 ui.py 'Search'; ./s 'sleep 2; input text Fran; sleep 3'; python3 ui.py 'Français'; ./s 'sleep 3'; python3 ui.py 'France'; ./s 'sleep 4'
python3 ui.py 'More options'; ./s 'sleep 2'; python3 ui.py 'Remove'; ./s 'sleep 2'; python3 ui.py 'English (United States)'; ./s 'sleep 1'; python3 ui.py 'Remove'; ./s 'sleep 3'; python3 ui.py 'Remove'; ./s 'sleep 3'; python3 ui.py 'Modifier'; ./s 'sleep 4; am get-config | head -1 | cut -c1-30; dumpsys telephony.registry | grep -m1 -oE "mVoiceRegState=[0-9]\([A-Z_]+\)"; input keyevent 3'
