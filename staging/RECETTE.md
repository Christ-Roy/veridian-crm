# Recette et bascule du CRM vers k3s

Nomad reste la prod tant que cette page n'a pas été jouée de bout en bout. Ordre : staging, puis prod. Toutes les
mesures rendent 0 vrai, 1 faux, 2 non abouti.

## 1. Prérequis (session infra)
- `pg-saas-ca` (prod) et `crm-staging-pg-ac` (staging) posés dans le namespace, avec la seule clé `ca.crt`.
- `crm-pg.bases.svc` et `crm-staging-pg.bases.svc` dans le certificat servi par leur base (verify-full).
- `garage-s3.garage.svc:3900` joignable depuis `crm` et `crm-staging`, et visant **le Garage actuel** (les 3 nœuds
  tailnet `:3900` de Nomad tant qu'il y vit) : même grappe, bucket `crm` (prod) et `crm-staging`, clés inchangées. Relevé
  du 23/12 : 2 487 objets, 1,65 Go dans `crm`. Après la bascule, le même décompte doit se relire depuis un pod `crm`.
- Certificats génériques `*.crm.app.veridian.site` et `*.crm.staging.veridian.site` (sous-domaine de chaque espace client).
- Secrets de `SECRETS.md` créés, même nom de clé que la Variable.

## 2. Files BullMQ : vidange, pas copie du RDB
Choix : vidange, puis inscription des crons par `crm-migrer`. Relevé du 23/12 (prod Nomad) : 28 files, **0 job en
attente**, 31 crons répétés, 62 jobs en échec sans valeur. La copie du RDB imposerait le même arrêt des deux côtés,
apporterait les échecs, les verrous et les caches de l'ancienne instance, et ne servirait qu'aux crons, que
`cron:register:all` réinscrit de toute façon à la version de l'image. Ce qui se perd avec l'ancien Redis : les sessions
express de 30 min (états d'OAuth en cours) et les caches, reconstruits depuis la base.

Mesure : `scripts/ci/files-bullmq.sh nomad crm` ou `files-bullmq.sh k8s crm [--crons 31]` (jeton d'exec Nomad émis seul).
Vue échouer le 23/12 : un job posé dans une file de staging donne `PAS VIDE`, code 1 ; `--crons 32` sur la prod, code 1.

**Piège corrigé au passage** : sous Nomad, personne n'inscrit les crons depuis le 27/11 (DISABLE_CRON_JOBS_REGISTRATION
sur le serveur ET le worker). Les 31 crons de la prod ne vivent que dans son Redis : s'il perd ses données, plus aucun
cron ne tourne, sans alerte. Sur k3s, `crm-migrer` les inscrit à chaque version d'image.

## 3. Bascule de la prod
1. **k3s prêt, worker éteint** (`eteint: true` dans `valeurs-prod.yaml`) : `crm-redis` sain, `crm-migrer` réussi, les
   deux `crm` prêts. `files-bullmq.sh k8s crm --crons 31` : code 0 (crons inscrits, aucune file).
2. **Trafic vers k3s** (session infra : entrée et DNS de `crm.app` et `*.crm.app`). Puis arrêter le groupe `stack` du
   job `crm` : plus aucun serveur Nomad ne produit de job.
3. **Vidange** : le worker de Nomad finit ce qui reste. Rejouer `files-bullmq.sh nomad crm` jusqu'au code 0, puis
   arrêter aussitôt le groupe `worker` (`nomad-v raw job scale crm worker 0`). Un cron qui part entre la mesure et
   l'arrêt est rejoué à son tick suivant sur k3s.
4. **Worker k3s allumé** : commit qui retire `eteint: true` du worker (`[skip ci]`), Argo le déploie.
   `files-bullmq.sh k8s crm --crons 31` : code 0, et les files repassent à zéro après chaque tick.
5. **Parcours réel** (section 4), sur `crm.app.veridian.site`.
6. Groupe `redis` du job `crm` arrêté, et volume `/opt/veridian-prod/crm/redis` supprimé une fois le parcours vert.

Retour arrière avant l'étape 6 : éteindre le worker k3s, vider ses files (`files-bullmq.sh k8s crm`), rendre le
trafic à Nomad et relancer `stack` et `worker` (Redis de Nomad intact, crons compris).

## 4. Parcours réel à rejouer (staging, puis prod)
Sur ce qui est servi par k3s, jamais sur un dry-run.
1. **Routes** : `curl -sI` sur `https://crm.app.veridian.site/healthz`, sur `/healthz/base` (200 = base lue), et sur
   le sous-domaine d'un espace client (règle HostRegexp). Un fichier `/assets/*.js` de la page doit répondre avec
   `Cache-Control: public, max-age=31536000, immutable` et `Content-Encoding` (route assets).
2. **Connexion par le Hub, dans un vrai navigateur** : `scripts/ci/parcours-node02.sh <dossier>` en prod,
   `parcours-staging.py <url> <dossier> <n> coupee|allumee` en staging (identité, rebond, déconnexion, aucun hôte tiers).
   Une session déjà ouverte avant la bascule doit rester ouverte, sinon une reconnexion par le Hub suffit.
3. **Fichiers sur Garage** : `scripts/ci/preuve-stockage-s3.py --env prod` (fichier relu à l'identique).
4. **API et agents** : `scripts/ci/preuve-jeton-app.sh <hôte-espace>` (REST, GraphQL, MCP par le jeton d'app),
   `twenty-admin --env prod agent:preuve <ws> --email <membre>` (clé Admin, webhook signé reçu, révocation),
   `preuve-webhook-role.py <jetable> --env prod`.
5. **Gmail par le Hub** : un envoi « TEST » depuis une fiche de test (pas ed3410e6), reçu dans la boîte, puis la fiche
   à un seul message après l'import IMAP du worker (fusion par `X-Veridian-Envoi`).
6. **Crons** : après 15 min, un mail reçu par une boîte connectée apparaît dans le CRM (import planifié joué par le
   worker k3s), et `files-bullmq.sh k8s crm --crons 31` reste en 0.
7. **Base chiffrée** : dans `pg_stat_ssl` joint à `pg_stat_activity`, toutes les connexions du rôle `twenty` en TLS.
8. **Journaux** : aucun redémarrage en boucle (`kubectl -n crm get pods`), aucune erreur au démarrage de `crm`
   ni de `crm-worker`.

Silence réseau (`capture-sortante.sh`) : l'outil vise un conteneur Docker de Nomad ; l'équivalent k3s reste à écrire.
