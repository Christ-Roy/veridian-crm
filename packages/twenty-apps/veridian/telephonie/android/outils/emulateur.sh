#!/usr/bin/env bash
# Banc émulateur Android « Téléphonie CRM ». S'exécute SUR rise (docker + /dev/kvm locaux).
# Un conteneur par suffixe : emu-telephonie-<suffixe>, retiré par `down`. Images système Google (google_apis)
# via sdkmanager, cmdline-tools vérifiés par SHA-256 comme dans .github/workflows/telephonie-android.yaml.
#
#   emulateur.sh up <suffixe> [android-36|android-34|system-images;...]   lance, attend le boot (borné)
#   emulateur.sh down <suffixe>                                          adb emu kill, docker rm -f, vérifie
#   emulateur.sh etat                                                    liste les emu-telephonie-*
#   emulateur.sh mesurer <suffixe>                                       sondes (a) à (f), journal mesures.txt
#   emulateur.sh build-image                                             (re)construit l'image de base
#
# Codes de sortie : 0 vrai, 1 faux, 2 non abouti (délai dépassé, rien ne prouve ni l'échec ni la réussite).
# Fichiers : $HOME/emu-telephonie/{docker,avd,logs}. Aucune tâche planifiée, aucun pkill.
set -euo pipefail

BASE="${EMU_BASE:-$HOME/emu-telephonie}"
IMG="emu-telephonie-base:ubuntu22.04"
VOL="emu-telephonie-sdk"
PREFIX="emu-telephonie-"
RESEAU="emu-telephonie-net"
RESEAU_SUBNET="fd00:76:e4::/64"
UP_TIMEOUT="${UP_TIMEOUT:-1500}"
NET_TIMEOUT="${NET_TIMEOUT:-240}"
BOOT_TIMEOUT="${BOOT_TIMEOUT:-900}"

die() { echo "$*" >&2; exit 1; }

nom() {
  [[ "${1:-}" =~ ^[a-z0-9][a-z0-9-]{0,29}$ ]] || die "suffixe invalide : ${1:-vide} (a-z, 0-9, tiret, 30 max)"
  echo "${PREFIX}$1"
}

pkg() {
  case "${1:-android-36}" in
    android-[0-9]*) echo "system-images;$1;google_apis;x86_64" ;;
    "system-images;"*) echo "$1" ;;
    *) die "image inconnue : $1 (attendu android-NN ou system-images;...)" ;;
  esac
}

run_state() { docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null || echo false; }

# Le modem virtuel de l'émulateur (ranchu, port 43201 sur ::1) échoue avec « Name or service not known »
# si le conteneur n'a QUE la boucle locale IPv6 : getaddrinfo(AI_ADDRCONFIG) écarte ::1 (mesuré 06/12/2026 :
# « Address family for hostname not supported »). Sans modem : réseau OUT_OF_SERVICE, aucun appel visible.
# Le réseau dédié donne une adresse IPv6 non bouclée au conteneur, sans toucher au bridge par défaut.
# Il reste en place entre deux lancements (comme le volume SDK).
reseau() {
  docker network inspect "$RESEAU" >/dev/null 2>&1 \
    || docker network create --ipv6 --subnet "$RESEAU_SUBNET" "$RESEAU" >/dev/null
}

# Le boot Android ne suffit pas : le réseau mobile (IN_SERVICE, SIM chargée) arrive 10 s à 2 min après le boot.
# Un appel passé avant est perdu (mesuré 06/12 : mCallState=0). Attente bornée, 0 si IN_SERVICE, 1 sinon.
attendre_reseau() {
  local C="$1" DL=$(( $(date +%s) + NET_TIMEOUT ))
  local S
  while [ "$(date +%s)" -lt "$DL" ]; do
    # Sortie capturée d'abord : un « grep -q » en tube sortirait tôt et, avec pipefail, ferait échouer le test.
    S=$(timeout 15 docker exec "$C" adb -s emulator-5554 shell dumpsys telephony.registry 2>/dev/null || true)
    case "$S" in *'mVoiceRegState=0(IN_SERVICE)'*) return 0 ;; esac
    sleep 5
  done
  return 1
}

construire_image() {
  mkdir -p "$BASE/docker" "$BASE/logs" "$BASE/avd"
  cat > "$BASE/docker/Dockerfile" <<'DOCKERFILE'
FROM ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl unzip procps openjdk-17-jdk-headless \
    libpulse0 libnss3 libxkbfile1 libgl1 libxcomposite1 libxcursor1 libxi6 libxtst6 libasound2 \
    libx11-xcb1 libxrandr2 libxrender1 libxext6 \
 && rm -rf /var/lib/apt/lists/*
ENV ANDROID_SDK_ROOT=/opt/android-sdk ANDROID_HOME=/opt/android-sdk \
    ANDROID_USER_HOME=/root/.android ANDROID_AVD_HOME=/root/.android/avd
ENV PATH=/opt/android-sdk/platform-tools:/opt/android-sdk/emulator:/opt/android-sdk/cmdline-tools/latest/bin:$PATH
COPY entrypoint.sh /usr/local/bin/emu-entrypoint
RUN chmod 755 /usr/local/bin/emu-entrypoint
ENTRYPOINT ["/usr/local/bin/emu-entrypoint"]
DOCKERFILE
  cat > "$BASE/docker/entrypoint.sh" <<'ENTRYPOINT'
#!/usr/bin/env bash
# Dans le conteneur : SDK (volume), AVD, émulateur sans fenêtre, attente boot bornée, résultat dans /logs/RESULT.
set -euo pipefail
SDK=/opt/android-sdk
LOG=/logs
ADB=$SDK/platform-tools/adb
SM=$SDK/cmdline-tools/latest/bin/sdkmanager
AM=$SDK/cmdline-tools/latest/bin/avdmanager
CMD_ZIP=commandlinetools-linux-11076708_latest.zip
CMD_SHA256=2d2d50857e4eb553af5a6dc3ad507a17adf43d115264b1afc116f95c92e5e258
: "${IMAGE_PKG:?IMAGE_PKG absent}"
: "${AVD_NAME:?AVD_NAME absent}"
PLATFORM="platforms;$(echo "$IMAGE_PKG" | cut -d';' -f2)"
IMG_DIR=$SDK/system-images/$(echo "$IMAGE_PKG" | cut -d';' -f2- | tr ';' '/')
mkdir -p "$LOG"
say() { echo "[$(date -u +%FT%TZ)] $*" | tee -a "$LOG/entrypoint.log"; }
nettoyer() { rm -rf /root/.android/avd /root/.android/telephonie-*.ini 2>/dev/null || true; }
trap 'rc=$?; say "sortie, code $rc"; [ -f "$LOG/RESULT" ] || echo "$rc" > "$LOG/RESULT"; nettoyer; exit $rc' EXIT

if [ ! -x "$SM" ]; then
  say "téléchargement cmdline-tools (dl.google.com, SHA-256 vérifié)"
  D=$(mktemp -d)
  curl -fsSL -o "$D/$CMD_ZIP" "https://dl.google.com/android/repository/$CMD_ZIP"
  echo "$CMD_SHA256  $D/$CMD_ZIP" | sha256sum -c -
  mkdir -p "$SDK/cmdline-tools"
  unzip -q "$D/$CMD_ZIP" -d "$SDK/cmdline-tools"
  rm -rf "$SDK/cmdline-tools/latest"
  mv "$SDK/cmdline-tools/cmdline-tools" "$SDK/cmdline-tools/latest"
  rm -rf "$D"
  say "cmdline-tools en place"
fi

if [ ! -f "$IMG_DIR/source.properties" ] || [ ! -x "$SDK/emulator/emulator" ]; then
  say "sdkmanager : licences, puis platform-tools emulator $PLATFORM build-tools;35.0.0 $IMAGE_PKG"
  "$SM" --licenses < <(yes) >>"$LOG/sdkmanager.log" 2>&1 || true
  "$SM" --install "platform-tools" "emulator" "$PLATFORM" "build-tools;35.0.0" "$IMAGE_PKG" \
    < <(yes) >>"$LOG/sdkmanager.log" 2>&1
  say "paquets installés"
fi
{
  echo "== image"; cat "$IMG_DIR/source.properties"
  echo "== emulator"; cat "$SDK/emulator/source.properties"
  sha256sum "$IMG_DIR/source.properties" "$SDK/emulator/source.properties"
} > "$LOG/versions.txt"

"$AM" create avd -n "$AVD_NAME" -k "$IMAGE_PKG" -d pixel_6 --force < <(echo no) >>"$LOG/avdmanager.log" 2>&1
say "AVD $AVD_NAME créé"

export ANDROID_USER_HOME=/root/.android ANDROID_AVD_HOME=/root/.android/avd
"$ADB" start-server >>"$LOG/adb.log" 2>&1 || true
T0=$(date +%s)
say "démarrage émulateur (cold boot, -no-window, -no-audio, swiftshader_indirect)"
"$SDK/emulator/emulator" -avd "$AVD_NAME" -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect \
  -no-snapshot -wipe-data -no-metrics -port 5554 >>"$LOG/emulator.log" 2>&1 &
EMU=$!
stop() {
  say "arrêt demandé : adb emu kill"
  timeout 60 "$ADB" -s emulator-5554 emu kill >/dev/null 2>&1 || true
  wait "$EMU" 2>/dev/null || true
  exit 0
}
trap stop TERM INT

P=""
DEADLINE=$(( $(date +%s) + BOOT_TIMEOUT ))
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  if ! kill -0 "$EMU" 2>/dev/null; then
    say "FAUX : émulateur sorti avant le boot (voir emulator.log)"
    echo 1 > "$LOG/RESULT"; exit 1
  fi
  P=$(timeout 15 "$ADB" -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)
  [ "$P" = 1 ] && break
  sleep 5
done
if [ "$P" != 1 ]; then
  say "NON ABOUTI : sys.boot_completed absent après ${BOOT_TIMEOUT} s"
  echo 2 > "$LOG/RESULT"; exit 2
fi
SECS=$(( $(date +%s) - T0 ))
echo "$SECS" > "$LOG/boot_secondes"
say "BOOT OK en ${SECS} s, release $(timeout 15 "$ADB" -s emulator-5554 shell getprop ro.build.version.release | tr -d '\r')"
echo 0 > "$LOG/RESULT"
wait "$EMU" || true
ENTRYPOINT
  chmod 755 "$BASE/docker/entrypoint.sh"
  nice -n 19 docker build -q -t "$IMG" "$BASE/docker" >/dev/null
  echo "image $IMG construite"
}

cmd_up() {
  local S C P AVD KVM_GID T0 DL RC
  S="${1:-}"; C=$(nom "$S"); P=$(pkg "${2:-android-36}")
  if [ "$(run_state "$C")" = true ] || [ -n "$(docker ps -aq --filter "name=^$C$")" ]; then
    die "$C existe déjà : lance d'abord « down $S »"
  fi
  [ -c /dev/kvm ] || die "FAUX : /dev/kvm absent"
  KVM_GID=$(getent group kvm | cut -d: -f3)
  [ -n "$KVM_GID" ] || die "FAUX : groupe kvm introuvable"
  if ! docker image inspect "$IMG" >/dev/null 2>&1; then construire_image; fi
  mkdir -p "$BASE/logs/$S" "$BASE/avd"
  rm -f "$BASE/logs/$S/RESULT" "$BASE/logs/$S/boot_secondes"
  rm -rf "$BASE/avd/$S"
  local AVDT
  AVDT=$(mktemp -d "$BASE/avd/jetable-$S.XXXXXX")
  echo "$AVDT" > "$BASE/logs/$S/avd-jetable"
  AVD="telephonie-$S"
  reseau
  T0=$(date +%s)
  docker run -d --name "$C" --rm --device /dev/kvm --group-add "$KVM_GID" --network "$RESEAU" \
    --cpus 4 --memory 6g --memory-swap 6g --shm-size 1g \
    -v "$VOL:/opt/android-sdk" \
    -v "$AVDT:/root/.android" \
    -v "$BASE/logs/$S:/logs" \
    -e IMAGE_PKG="$P" -e AVD_NAME="$AVD" -e BOOT_TIMEOUT="$BOOT_TIMEOUT" \
    "$IMG" >/dev/null
  echo "up : $C lancé (image système $P), attente du boot, délai ${UP_TIMEOUT} s"
  DL=$(( T0 + UP_TIMEOUT ))
  while [ ! -f "$BASE/logs/$S/RESULT" ]; do
    if [ "$(run_state "$C")" != true ] && [ ! -f "$BASE/logs/$S/RESULT" ]; then
      echo "FAUX : $C arrêté sans résultat (docker logs $C, ou $BASE/logs/$S/)" >&2; exit 1
    fi
    if [ "$(date +%s)" -ge "$DL" ]; then
      echo "NON ABOUTI : pas de résultat après ${UP_TIMEOUT} s (le conteneur tourne encore)" >&2; exit 2
    fi
    sleep 15
  done
  RC=$(cat "$BASE/logs/$S/RESULT")
  if [ "$RC" != 0 ]; then
    echo "up en échec, code $RC (journal : $BASE/logs/$S/entrypoint.log)" >&2; exit "$RC"
  fi
  [ -f "$BASE/logs/$S/boot_secondes" ] || { echo "FAUX : résultat 0 sans boot_secondes (incohérent, voir $BASE/logs/$S/)" >&2; exit 1; }
  if ! attendre_reseau "$C"; then
    echo "NON ABOUTI : boot OK mais réseau pas IN_SERVICE après ${NET_TIMEOUT} s (docker exec $C adb -s emulator-5554 shell dumpsys telephony.registry)" >&2
    exit 2
  fi
  echo "up OK : $C, boot en $(cat "$BASE/logs/$S/boot_secondes") s après docker run, réseau IN_SERVICE"
  echo "émulateur : emulator-5554 ; adb (port 5555) interne au conteneur : docker exec $C adb -s emulator-5554 shell"
}

effacer_avd_jetable() {
  local F="$BASE/logs/$1/avd-jetable" D
  [ -f "$F" ] || return 0
  D=$(cat "$F")
  if [ -d "$D" ]; then
    docker run --rm --user 0 -v "$D:/d" "$IMG" sh -c 'rm -rf /d/* /d/.[!.]* 2>/dev/null; true' >/dev/null 2>&1 || true
    rmdir "$D" 2>/dev/null || die "FAUX : $D n'a pas pu être effacé"
  fi
  rm -f "$F"
}

cmd_down() {
  local S C
  S="${1:-}"; C=$(nom "$S")
  if [ "$(run_state "$C")" = true ]; then
    timeout 60 docker exec "$C" adb -s emulator-5554 emu kill >/dev/null 2>&1 || true
    for _ in $(seq 1 30); do
      [ "$(run_state "$C")" = true ] || break
      sleep 2
    done
  fi
  docker rm -f "$C" >/dev/null 2>&1 || true
  if [ -n "$(docker ps -aq --filter "name=^$C$")" ]; then die "FAUX : $C subsiste"; fi
  effacer_avd_jetable "$S"
  echo "down OK : $C retiré, AVD jetable effacée"
}

cmd_etat() {
  if [ -z "$(docker ps -aq --filter "name=^$PREFIX")" ]; then
    echo "aucun conteneur $PREFIX*"
  else
    docker ps -a --filter "name=^$PREFIX" --format 'table {{.Names}}\t{{.Status}}\t{{.Image}}'
  fi
}

cmd_mesurer() {
  local S C E OUT A
  S="${1:-}"; C=$(nom "$S"); E="emulator-5554"; OUT="$BASE/logs/$S/mesures.txt"
  [ "$(run_state "$C")" = true ] || die "$C n'est pas lancé"
  A() { timeout 40 docker exec "$C" adb -s "$E" "$@"; }
  {
    echo "## mesures $(date -u +%FT%TZ) $C"
    echo "(a) release=$(A shell getprop ro.build.version.release | tr -d '\r') sdk=$(A shell getprop ro.build.version.sdk | tr -d '\r') boot_completed=$(A shell getprop sys.boot_completed | tr -d '\r') images=$(A shell getprop ro.product.cpu.abi | tr -d '\r')"
    echo "(b) settings get global adb_wifi_enabled = $(A shell settings get global adb_wifi_enabled | tr -d '\r')"
    echo "(b) clé adb_wifi dans settings list global : $(A shell settings list global | grep -c adb_wifi || true) ligne(s)"
    echo "(c) adb mdns check : $(timeout 20 docker exec "$C" adb mdns check 2>&1 | tr -d '\r' | head -2 | tr '\n' ' ')"
    echo "(c) adb mdns services (vu depuis le conteneur) :"
    timeout 20 docker exec "$C" adb mdns services 2>&1 | tr -d '\r' | sed 's/^/    /' || true
    echo "(c) dumpsys servicediscovery, occurrences _adb-tls : $(A shell 'dumpsys servicediscovery 2>&1' | grep -c '_adb-tls' || true)"
    attendre_reseau "$C" || echo "(d) ATTENTION : réseau pas IN_SERVICE, l'appel ci-dessous ne sonnera pas"
    A emu gsm call 0600000000 >/dev/null 2>&1 || true
    sleep 4
    echo "(d) appel entrant 0600000000 (fictif) : telephony $(A shell dumpsys telephony.registry | tr -d '\r' | grep -E 'mCallState|mCallIncomingNumber' | tr -s ' ' | tr '\n' ' ')"
    A emu gsm accept 0600000000 >/dev/null 2>&1 || true
    sleep 3
    echo "(d) après accept : $(A shell dumpsys telephony.registry | tr -d '\r' | grep -E 'mCallState' | tr -s ' ' | tr '\n' ' ')"
    A emu gsm cancel 0600000000 >/dev/null 2>&1 || true
    sleep 3
    echo "(d) après cancel : $(A shell dumpsys telephony.registry | tr -d '\r' | grep -E 'mCallState' | tr -s ' ' | tr '\n' ' ')"
    sleep 3
    echo "(d) journal d'appels (type 1 = entrant, duration en s, date en ms epoch) :"
    A shell content query --uri content://call_log/calls --projection number:type:duration:date | sed 's/^/    /'
    echo "(e) service media.audio_flinger : $(A shell service check media.audio_flinger | tr -d '\r')"
    echo "(e) dumpsys audio, mode : $(A shell dumpsys audio | tr -d '\r' | grep -m1 -iE 'mode' || true)"
    echo "(e) audio_flinger, lignes output/input : $(A shell dumpsys media.audio_flinger | tr -d '\r' | grep -ciE 'output|input' || true)"
    echo "(f) boot à froid : $(cat "$BASE/logs/$S/boot_secondes" 2>/dev/null || echo ?) s"
    echo "(f) mémoire conteneur (cgroup) : $(docker stats --no-stream --format '{{.MemUsage}} cpu={{.CPUPerc}}' "$C")"
  } | tee "$OUT"
}

case "${1:-}" in
  up) cmd_up "${2:-}" "${3:-android-36}" ;;
  down) cmd_down "${2:-}" ;;
  etat) cmd_etat ;;
  mesurer) cmd_mesurer "${2:-}" ;;
  build-image) construire_image ;;
  *)
    echo "usage: $0 up <suffixe> [android-36|android-34|system-images;...] | down <suffixe> | etat | mesurer <suffixe> | build-image" >&2
    exit 2
    ;;
esac
