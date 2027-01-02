#!/usr/bin/env bash
# mutations-restauration-structure.sh : éprouve epreuve-restauration-structure.mjs sur un vrai PostgreSQL embarqué (02/01/2027). Chaque sabotage
# (données, forme, liens ou droits mal rendus) doit faire tomber l’épreuve.
# Sortie : 0 tous détectés (compte affiché) · 1 sabotage non détecté · 2 base non verte ou sabotage inapplicable
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

B=packages/twenty-server/src
LOG=$(mktemp "${TMPDIR:-/tmp}/mutation-restauration.XXXXXX")
SAUVE=$(mktemp "${TMPDIR:-/tmp}/mutation-restauration-sauve.XXXXXX")
FICHIER_EN_COURS=""
restaurer() { [ -n "$FICHIER_EN_COURS" ] && [ -s "$SAUVE" ] && cp "$SAUVE" "$FICHIER_EN_COURS"; rm -f "$LOG" "$SAUVE"; rm -rf "$PG"; }
trap restaurer EXIT

PG=$(mktemp -d "${TMPDIR:-/tmp}/pglite.XXXXXX")
jouer() {
  [ -d "$PG/node_modules" ] || npm install --prefix "$PG" --no-audit --no-fund --ignore-scripts @electric-sql/pglite@0.6.4 >"$LOG" 2>&1 || { tail -5 "$LOG"; echo "NON ABOUTI : PGlite non installé"; exit 2; }
  node --experimental-strip-types --no-warnings scripts/ci/epreuve-restauration-structure.mjs "$PG" >"$LOG" 2>&1
}
jouer || { tail -40 "$LOG"; echo "NON ABOUTI : épreuve rouge sans sabotage"; exit 2; }
echo "base verte"

total=0
detectes=0
rate=0
saboter() {
  local nom="$1" fichier="$2" avant="$3" apres="$4"
  total=$((total + 1))
  cp "$fichier" "$SAUVE"
  FICHIER_EN_COURS="$fichier"
  node -e '
    const fs = require("fs");
    const [p, a, b] = process.argv.slice(1);
    const s = fs.readFileSync(p, "utf8");
    if (!s.includes(a)) process.exit(1);
    fs.writeFileSync(p, s.replace(a, () => b));
  ' "$fichier" "$avant" "$apres" || { cp "$SAUVE" "$fichier"; echo "NON ABOUTI : motif absent ($nom)"; exit 2; }
  if jouer; then
    echo "NON DÉTECTÉ : $nom"; rate=1
  elif grep -q 'Test suite failed to run' "$LOG"; then
    cp "$SAUVE" "$fichier"; echo "NON ABOUTI : la spec n'a pas tourné ($nom)"; exit 2
  else
    echo "détecté : $nom"; detectes=$((detectes + 1))
  fi
  cp "$SAUVE" "$fichier"
  FICHIER_EN_COURS=""
}

Q=$B/engine/core-modules/veridian-corbeille/utils/structure-bin-sql.util.ts
saboter "fiches non rendues" "$Q" "  for (const source of sourcesOf('fiche')) {" "  for (const source of [] as string[]) {"
saboter "défauts et colonnes obligatoires perdus" "$Q" "  await build(5, 8);" "  await build(6, 8);"
saboter "clés et index perdus" "$Q" "  await build(5, 8);" "  await build(5, 5);"
saboter "valeurs d'énumération dans le désordre" "$Q" "ORDER BY l.enumsortorder" "ORDER BY l.enumlabel"
saboter "lien vers une fiche disparue gardé" "$Q" "SELECT 7, 0, k.conname" "SELECT 9, 0, k.conname"
saboter "droit d'un rôle supprimé rendu" "$Q" "conditions.map((condition) => \`AND \${condition}\`).join(' ')" "''"
saboter "onglet par défaut et auteur perdus" "$Q" "rule === 'n' && from !== to" "false"
saboter "geste inconnu accepté" "$Q" "  if (sources.length === 0) {" "  if (false) {"
saboter "champ rendu sans son objet" "$Q" "    if (!found) {" "    if (false) {"
saboter "copie gardée après retour" "$Q" "  await executor.query(\`DELETE FROM \${bin} WHERE \"geste\" = \$1\`, [gesture]);" ""
saboter "fiche absorbée perdue" "$Q" "ELSE 'absorbee' END" "ELSE 'perdue' END"
saboter "gagnante non rétablie" "$Q" "  if (rewritten.length > 0) {" "  if (false) {"
saboter "retouches écrasées" "$Q" "AND to_jsonb(t)->k.key IS NOT DISTINCT FROM a.\"donnee\"->k.key" ""
saboter "note redonnée à un autre reprise de force" "$Q" "t.\${quote(name)}::text IN (m.\"identifiant\", b.\"donnee\"->>'avant')" "true"
saboter "doublon laissé en corbeille" "$Q" "= m.\"supprimeLe\" THEN NULL" "IS NULL THEN NULL"
saboter "app absente ignorée" "$Q" "  if (owners.some(({ reinstalled }) => !reinstalled)) {" "  if (false) {"
saboter "liens d'une app réinstallée perdus" "$Q" "    for (const { column, parent } of links) {" "    for (const { column, parent } of [] as typeof links) {"
saboter "succès annoncé sans rien rendre" "$Q" "  if (definitions + fiches + valeurs === 0) {" "  if (false) {"

echo "$detectes/$total sabotages détectés"
exit "$rate"
