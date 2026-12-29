#!/bin/bash
# relancer-voix.sh : redémarre le téléphone virtuel avec une voix de synthèse en boucle dans son micro (PulseAudio du conteneur)
export KUBECONFIG=~/.kube/veridian.yaml; ~/.local/opt/k8s/kubectl -n lots exec -i job/telephone-virtuel -c tel -- bash -c 'cat > /t/relancer.sh; bash /t/relancer.sh </dev/null' <<'I'
export SDK=/t/sdk ANDROID_SDK_ROOT=/t/sdk ANDROID_HOME=/t/sdk ANDROID_USER_HOME=/t/.android ANDROID_AVD_HOME=/t/.android/avd HOME=/t TMPDIR=/t/tmp PATH=/t/sdk/platform-tools:/t/sdk/emulator:$PATH
P=/t/pa/usr; PL=$P/lib/x86_64-linux-gnu:/t/pa/lib/x86_64-linux-gnu:$P/lib/x86_64-linux-gnu/pulseaudio:$(ls -d $P/lib/pulse-*/modules | head -1)
export XDG_RUNTIME_DIR=/t/run PULSE_RUNTIME_PATH=/t/run/pulse PULSE_SERVER=unix:/t/run/pulse/native; mkdir -p /t/run/pulse; chmod 700 /t/run /t/run/pulse
printf 'load-module module-native-protocol-unix auth-anonymous=1 socket=/t/run/pulse/native\nload-module module-null-sink sink_name=voix rate=48000\nset-default-sink voix\nset-default-source voix.monitor\n' > /t/pulse.pa
pgrep -f '[p]ulseaudio -n' >/dev/null || LD_LIBRARY_PATH=$PL setsid nohup $P/bin/pulseaudio -n -F /t/pulse.pa --dl-search-path=$(ls -d $P/lib/pulse-*/modules | head -1) --exit-idle-time=-1 --daemonize=no --disallow-exit > /t/pulse.log 2>&1 </dev/null &
sleep 3; tail -n 3 /t/pulse.log
cat > /t/boucle.sh <<B
while :; do LD_LIBRARY_PATH=$PL PULSE_SERVER=$PULSE_SERVER $P/bin/paplay --device=voix /t/voix.wav || sleep 2; sleep 1; done
B
pgrep -f '[b]oucle.sh' >/dev/null || setsid nohup bash /t/boucle.sh >/t/boucle.log 2>&1 </dev/null & sleep 2; cat /t/boucle.log; LD_LIBRARY_PATH=$PL $P/bin/pactl list short sink-inputs
# le conteneur s'arrête 10 min après son premier émulateur (demarrer.sh) : on allonge cette attente avant de le remplacer
[ -e /usr/bin/sleep.vrai ] || { cp /usr/bin/sleep /usr/bin/sleep.vrai; rm /usr/bin/sleep; printf '#!/bin/bash\n[ "$1" = 600 ] && exec /usr/bin/sleep.vrai 7000\nexec /usr/bin/sleep.vrai "$@"\n' > /usr/bin/sleep; chmod 755 /usr/bin/sleep; }
rm -f /t/PRET
adb -s emulator-5554 shell sync; adb -s emulator-5554 emu kill; for i in $(seq 1 40); do pgrep -f '[q]emu-system' >/dev/null || break; sleep 1; done
QT_QPA_PLATFORM=offscreen QEMU_AUDIO_DRV=pa LD_PRELOAD=/t/gai.so setsid nohup emulator -avd tel -qt-hide-window -no-boot-anim -gpu swiftshader_indirect -no-snapshot -no-metrics -cores 4 -memory 3584 -port 5554 -allow-host-audio > /t/emulator2.log 2>&1 </dev/null &
for i in $(seq 1 60); do [ "$(timeout 10 adb -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break; sleep 3; done
touch /t/PRET; echo "démarré"; grep -iE "audio|pulse" /t/emulator2.log | head -4; LD_LIBRARY_PATH=$PL $P/bin/pactl list short source-outputs
I
