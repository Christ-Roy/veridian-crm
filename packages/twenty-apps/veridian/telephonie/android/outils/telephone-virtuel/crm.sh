#!/bin/bash
# crm.sh : appels de l'espace jetable, sans leur contenu
twenty-admin --env prod run $(cat ${TEL_ETAT:-~/.local/share/veridian-telephonie}/jetable.nom) -- api rest '/rest/appels?limit=20' 2>/dev/null | python3 -I -c '
import json,sys
d=json.load(sys.stdin); l=d["data"]["appels"]; print("appels au CRM :",d.get("totalCount",len(l)))
for a in l: print(" ",a["direction"],a["dureeSecondes"],"s · personne", "oui" if a.get("personId") else "non","· son", len(a.get("enregistrement") or []),"· texte", bool(a.get("transcription")),"·",a["createdAt"][11:19])'
