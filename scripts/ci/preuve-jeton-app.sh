#!/usr/bin/env bash
# preuve-jeton-app.sh <hote-espace> : le jeton d'app du Hub (`veridian jeton crm`) ouvre REST, GraphQL et MCP du CRM
# avec les droits de la personne, et rien d'autre (13/12/2026). Lecture seule, jeton jamais affiché.
# Attendu : 200 sur l'hôte de son espace et sur le domaine nu ; 401 avec un jeton altéré ; 403 sur un espace inconnu ;
# 401 avec un jeton d'une autre audience (si le Hub en délivre un).
# Sortie : 0 vrai · 1 faux · 2 non abouti.
set -uo pipefail
ESPACE="${1:?usage: preuve-jeton-app.sh <hote-espace> [domaine-nu]}"
NU="${2:-crm.app.veridian.site}"
J=$(veridian jeton crm 2>/dev/null)
[ "$(printf '%s' "$J" | tr -cd '.' | wc -c)" = 2 ] || { echo "NON ABOUTI : veridian jeton crm ne rend pas de jeton"; exit 2; }
T=$(mktemp); trap 'rm -f "$T"' EXIT
echec=0

appel() {
  local jeton="$1" hote="$2" chemin="$3" corps="${4:-}"
  if [ -n "$corps" ]; then
    curl -s -m 20 -o "$T" -w '%{http_code}' -H "Authorization: Bearer $jeton" -H 'content-type: application/json' \
      -H 'accept: application/json, text/event-stream' -d "$corps" "https://$hote$chemin"
  else
    curl -s -m 20 -o "$T" -w '%{http_code}' -H "Authorization: Bearer $jeton" "https://$hote$chemin"
  fi
}

attendre() {
  local nom="$1" attendu="$2" obtenu="$3"
  if [ "$obtenu" = "$attendu" ]; then echo "OK    $nom : $obtenu"
  elif [ "$obtenu" = 000 ] || [ "${obtenu:0:1}" = 5 ]; then echo "NON ABOUTI $nom : $obtenu $(head -c 120 "$T")"; exit 2
  else echo "FAUX  $nom : attendu $attendu, obtenu $obtenu $(head -c 160 "$T" | tr '\n' ' ')"; echec=1; fi
}

GQL='{"query":"{ companies(first: 1) { totalCount } }"}'
MCP='{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
for H in "$ESPACE" "$NU"; do
  attendre "$H REST" 200 "$(appel "$J" "$H" '/rest/companies?limit=1')"
  code=$(appel "$J" "$H" /graphql "$GQL")
  grep -q '"errors"' "$T" && code="$code+errors"
  attendre "$H GraphQL" 200 "$code"
  attendre "$H MCP" 200 "$(appel "$J" "$H" /mcp "$MCP")"
done

ALTERE="${J%?}$( [ "${J: -1}" = A ] && echo B || echo A )"
attendre "jeton altéré, REST" 401 "$(appel "$ALTERE" "$ESPACE" '/rest/companies?limit=1')"
INCONNU="espace-inexistant-$(date +%s).${NU}"
attendre "espace inconnu, REST" 403 "$(appel "$J" "$INCONNU" '/rest/companies?limit=1')"

AUTRE=$(veridian jeton notifuse 2>/dev/null || true)
if [ "$(printf '%s' "$AUTRE" | tr -cd '.' | wc -c)" = 2 ]; then
  attendre "audience notifuse, REST" 401 "$(appel "$AUTRE" "$ESPACE" '/rest/companies?limit=1')"
  attendre "audience notifuse, MCP" 401 "$(appel "$AUTRE" "$ESPACE" /mcp "$MCP")"
else
  echo "SAUTÉ audience notifuse : le Hub ne délivre pas ce jeton ici (couvert par hub-rest-auth.veridian.spec.ts)"
fi

[ "$echec" = 0 ] && { echo "VRAI : le jeton d'app du Hub ouvre REST, GraphQL et MCP du CRM, et seulement à son porteur"; exit 0; }
exit 1
