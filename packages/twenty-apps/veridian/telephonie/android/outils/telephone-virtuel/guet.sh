#!/bin/bash
# rend la main quand le téléphone virtuel est prêt (0), quand le Job échoue (1), ou après 1 h d'attente en file (2)
export KUBECONFIG=~/.kube/veridian.yaml; K=~/.local/opt/k8s/kubectl; d=
for i in $(seq 1 400); do
 p=$($K -n lots get pods -l app.kubernetes.io/name=telephone-virtuel -o jsonpath='{.items[-1:].metadata.name} {.items[-1:].status.phase}' 2>/dev/null)
 case "$p" in *Running*) [ -z "$d" ] && { d=1; echo "$(date +%T) démarré : $p"; }; $K -n lots exec ${p% *} -- test -f /t/PRET 2>/dev/null && { $K -n lots logs ${p% *} | tail -n 25; exit 0; }; $K -n lots exec ${p% *} -- test -f /t/ECHEC 2>/dev/null && { echo ECHEC; $K -n lots logs ${p% *} | tail -n 40; exit 1; };;
  *Failed*|*Succeeded*) $K -n lots logs ${p% *} | tail -n 40; exit 1;; esac
 [ -z "$d" ] && [ $i -ge 240 ] && { echo "toujours en file après 1 h"; $K -n lots describe workload -l kueue.x-k8s.io/job-uid 2>/dev/null | tail -5; exit 2; }
 sleep 15; done; echo "pas prêt"; $K -n lots logs ${p% *} | tail -n 40; exit 1
