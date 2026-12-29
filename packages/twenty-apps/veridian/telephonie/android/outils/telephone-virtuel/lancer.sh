#!/bin/bash
# lancer.sh : crée le téléphone virtuel (Job `telephone-virtuel`, espace `lots`), attend qu'il soit prêt et le passe en français
set -e; cd "$(dirname "$0")"; export KUBECONFIG=~/.kube/veridian.yaml; K=~/.local/opt/k8s/kubectl
python3 -I -c 'import json,sys; j=json.load(open("job.json")); j["spec"]["template"]["spec"]["containers"][0]["command"][2]=open("demarrer.sh").read(); json.dump(j,sys.stdout)' | $K create -f -
./guet.sh && ./francais.sh
