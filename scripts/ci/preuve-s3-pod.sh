#!/usr/bin/env bash
# Preuve qu'un pod du CRM (worker par défaut) écrit, relit et efface un objet sur le stockage S3 qu'il vise,
# avec ses propres variables d'environnement, sans qu'aucun secret ne sorte du pod.
#   preuve-s3-pod.sh [namespace] [motif du pod]    (défaut : crm crm-worker)
# PREUVE_S3_SABOTAGE=1 vise un port fermé : la preuve doit sortir en 2.
# Codes : 0 vrai, 1 faux, 2 non abouti.
set -uo pipefail
NS="${1:-crm}"
MOTIF="${2:-crm-worker}"
K="${KUBECTL:-$HOME/.local/opt/k8s/kubectl}"
export KUBECONFIG="${KUBECONFIG:-$HOME/.kube/veridian.yaml}"
PODS=$("$K" -n "$NS" get pods --field-selector=status.phase=Running -o name 2>&1) || { echo "NON ABOUTI : $PODS"; exit 2; }
POD=$(grep -m1 -E "$MOTIF" <<<"$PODS") || { echo "NON ABOUTI : aucun pod $MOTIF dans $NS"; exit 2; }
SABOTAGE=()
[ -n "${PREUVE_S3_SABOTAGE:-}" ] && SABOTAGE=(env STORAGE_S3_ENDPOINT=http://127.0.0.1:9)
SORTIE=$("$K" -n "$NS" exec -i "$POD" -- "${SABOTAGE[@]}" node - 2>&1 <<'JS'
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('/app/node_modules/@aws-sdk/client-s3');
const { randomBytes } = require('node:crypto');
const e = process.env;
const s3 = new S3Client({ endpoint: e.STORAGE_S3_ENDPOINT, region: e.STORAGE_S3_REGION, forcePathStyle: true,
  credentials: { accessKeyId: e.STORAGE_S3_ACCESS_KEY_ID, secretAccessKey: e.STORAGE_S3_SECRET_ACCESS_KEY } });
const cle = `preuve-s3-pod/${Date.now()}.bin`;
const corps = randomBytes(32 * 1024);
(async () => {
  const debut = Date.now();
  await s3.send(new PutObjectCommand({ Bucket: e.STORAGE_S3_NAME, Key: cle, Body: corps }));
  const rep = await s3.send(new GetObjectCommand({ Bucket: e.STORAGE_S3_NAME, Key: cle }));
  const relu = Buffer.from(await rep.Body.transformToByteArray());
  await s3.send(new DeleteObjectCommand({ Bucket: e.STORAGE_S3_NAME, Key: cle }));
  const egal = relu.equals(corps);
  console.log(`${egal ? 'OK   ' : 'ECHEC'} ${process.env.HOSTNAME} vers ${e.STORAGE_S3_ENDPOINT} : objet écrit, relu ${egal ? 'à l\'identique' : 'DIFFÉRENT'}, effacé (${Date.now() - debut} ms)`);
  process.exit(egal ? 0 : 1);
})().catch((err) => { console.log(`NON ABOUTI : ${err.name} ${err.message}`); process.exit(2); });
JS
)
echo "$SORTIE" | tail -3
case "$SORTIE" in "OK "*) exit 0 ;; *ECHEC*) exit 1 ;; *) exit 2 ;; esac
