#!/usr/bin/env bash
# Construit le démon de capture (capture/shellserver) et le range dans les assets de l'app, là où la CI le cherche.
#   capture/construire.sh        # prérequis : JDK 21 (javac 21.*), ANDROID_HOME avec platforms;android-36 et build-tools;35.0.0
# Le jar n'est jamais versionné (.gitignore) : ce script et le job apk de la CI le produisent, de la même façon.
set -euo pipefail
ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${ANDROID_HOME:?ANDROID_HOME manquant (SDK avec platforms;android-36 et build-tools;35.0.0)}"
export BUILD_TOOLS="${BUILD_TOOLS:-35.0.0}"
export ANDROID_PLATFORM="${ANDROID_PLATFORM:-36}"

bash "$ICI/shellserver/build.sh"

ASSETS="$ICI/../app/src/main/assets"
mkdir -p "$ASSETS"
cp "$ICI/shellserver/jemrec-capture.jar" "$ASSETS/jemrec-capture.jar"
sha256sum "$ASSETS/jemrec-capture.jar"
