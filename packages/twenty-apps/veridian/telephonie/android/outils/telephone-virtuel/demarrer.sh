set -uo pipefail
export DEBIAN_FRONTEND=noninteractive SDK=/t/sdk ANDROID_SDK_ROOT=/t/sdk ANDROID_HOME=/t/sdk ANDROID_USER_HOME=/t/.android ANDROID_AVD_HOME=/t/.android/avd HOME=/t TMPDIR=/t/tmp
mkdir -p $SDK $ANDROID_AVD_HOME $TMPDIR; say() { echo "[$(date -u +%T)] $*"; }
trap 'c=$?; [ -f /t/PRET ] || { say "échec $c, pod gardé 10 min"; touch /t/ECHEC; sleep 600; }; exit $c' EXIT
mkdir -p /t/apt/partial /usr/local/sbin; for x in chown chgrp; do ln -sf /bin/true /bin/$x; done; say apt
apt-get -o APT::Sandbox::User=root update -qq && apt-get -o APT::Sandbox::User=root -o Dir::Cache::archives=/t/apt install -y -qq --no-install-recommends ca-certificates curl unzip procps openjdk-17-jre-headless libpulse0 libnss3 libxkbfile1 libgl1 libxcomposite1 libxcursor1 libxi6 libxtst6 libasound2 libx11-xcb1 libxrandr2 libxrender1 libxext6 gcc libc6-dev >/t/apt.log 2>&1; c=$?; say "apt code $c"; tail -n 6 /t/apt.log; rm -rf /t/apt; for x in curl unzip java; do command -v $x || exit 1; done
Z=commandlinetools-linux-11076708_latest.zip
curl -fsSL -o /t/tmp/$Z https://dl.google.com/android/repository/$Z || exit 2
echo "2d2d50857e4eb553af5a6dc3ad507a17adf43d115264b1afc116f95c92e5e258  /t/tmp/$Z" | sha256sum -c - || exit 1
mkdir -p $SDK/cmdline-tools; unzip -q /t/tmp/$Z -d $SDK/cmdline-tools; mv $SDK/cmdline-tools/cmdline-tools $SDK/cmdline-tools/latest; rm /t/tmp/$Z
B=$SDK/cmdline-tools/latest/bin
yes | $B/sdkmanager --licenses >/dev/null 2>&1
say "sdkmanager $IMAGE_PKG"; yes | $B/sdkmanager --install platform-tools emulator "$IMAGE_PKG" >/t/sdkmanager.log 2>&1; tail -c 300 /t/sdkmanager.log; du -sh $SDK
echo no | $B/avdmanager create avd -n tel -k "$IMAGE_PKG" -d pixel_6 --force >/t/avd.log 2>&1; tail -n 2 /t/avd.log
C=$ANDROID_AVD_HOME/tel.avd/config.ini; sed -i '/^disk.dataPartition.size/d;/^hw.ramSize/d;/^hw.keyboard/d' $C; printf 'disk.dataPartition.size=5G\nhw.ramSize=3072\nhw.keyboard=yes\n' >> $C
export PATH=$SDK/platform-tools:$SDK/emulator:$PATH
$SDK/emulator/emulator -accel-check
adb start-server >/dev/null 2>&1
cat > /t/gai.c <<'GAI'
#define _GNU_SOURCE
#include <dlfcn.h>
#include <netdb.h>
/* Pod sans IPv6 : getaddrinfo(AI_ADDRCONFIG) écarte ::1, où écoute le modem de l'émulateur. */
int getaddrinfo(const char *n, const char *s, const struct addrinfo *h, struct addrinfo **r) {
  static int (*vrai)(const char *, const char *, const struct addrinfo *, struct addrinfo **);
  if (!vrai) vrai = dlsym(RTLD_NEXT, "getaddrinfo");
  if (h && (h->ai_flags & AI_ADDRCONFIG)) { struct addrinfo c = *h; c.ai_flags &= ~AI_ADDRCONFIG; return vrai(n, s, &c, r); }
  return vrai(n, s, h, r);
}
GAI
gcc -shared -fPIC -O2 -o /t/gai.so /t/gai.c -ldl || exit 1
say démarrage
LD_PRELOAD=/t/gai.so $SDK/emulator/emulator -avd tel -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot -no-metrics -cores 4 -memory 3072 -port 5554 >/t/emulator.log 2>&1 &
E=$!
for i in $(seq 1 240); do kill -0 $E 2>/dev/null || { say "émulateur sorti"; tail -n 30 /t/emulator.log; exit 1; }
 [ "$(timeout 15 adb -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && { say "PRET Android $(adb -s emulator-5554 shell getprop ro.build.version.release)"; touch /t/PRET; break; }; sleep 5; done
wait $E
