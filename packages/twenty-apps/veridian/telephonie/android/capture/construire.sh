#!/usr/bin/env bash
# Construit le démon de capture (capture/shellserver) et le range dans les assets de l'app, là où la CI le cherche.
#   capture/construire.sh        # prérequis : JDK 21 (javac 21.*), ANDROID_HOME avec platforms;android-36 et build-tools;35.0.0
# Le jar n'est jamais versionné (.gitignore) : ce script et le job apk de la CI le produisent, de la même façon.
set -euo pipefail
ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${ANDROID_HOME:?ANDROID_HOME manquant (SDK avec platforms;android-36 et build-tools;35.0.0)}"
export BUILD_TOOLS="${BUILD_TOOLS:-35.0.0}"
export ANDROID_PLATFORM="${ANDROID_PLATFORM:-36}"

# Un démon par édition : il n'obéit qu'à son app et se retire quand elle est désinstallée. Celui de l'édition complète sort des
# sources telles quelles : mêmes octets, il n'est pas relancé sur les téléphones déjà en service.
construire() {
  local ASSETS="$ICI/../app/src/$1/assets"
  bash "$2/build.sh"
  mkdir -p "$ASSETS"
  cp "$2/jemrec-capture.jar" "$ASSETS/jemrec-capture.jar"
  sha256sum "$ASSETS/jemrec-capture.jar"
}
construire complete "$ICI/shellserver"
CLIENT="$(mktemp -d)"; trap 'rm -rf "$CLIENT"' EXIT
cp -r "$ICI/shellserver/." "$CLIENT/"
JAVA="$CLIENT/src/com/jemcik/jemrec/shell/Main.java"
sed -i 's/APP_PACKAGE = "site\.veridian\.telephonie";/APP_PACKAGE = "site.veridian.telephonie.client";/' "$JAVA"
[ "$(grep -c 'APP_PACKAGE = "site.veridian.telephonie.client";' "$JAVA")" = 1 ] || { echo "identifiant de l'app introuvable dans Main.java" >&2; exit 1; }
construire client "$CLIENT"
