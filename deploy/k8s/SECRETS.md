# Secrets du CRM (noms et clés, aucune valeur)

Créés par la session infra depuis les Variables Nomad, mêmes noms de clés. Chaque secret vit dans le namespace de
l'environnement (`crm` en prod, `crm-staging` en staging).

## `crm-app` (prod, depuis `nomad/jobs/crm`)
Toutes les clés deviennent des variables d'environnement du serveur et de la migration :
APP_SECRET, HUB_API_SECRET, HUB_API_SECRET_NEXT (pendant une rotation seulement), HUB_OIDC_CLIENT_ID,
HUB_OIDC_CLIENT_SECRET, HUB_OIDC_ISSUER, HUB_MAIL_CRM_CLIENT_ID, HUB_MAIL_CRM_CLIENT_SECRET, AUTH_GOOGLE_CLIENT_ID,
AUTH_GOOGLE_CLIENT_SECRET, AUTH_GOOGLE_APIS_CALLBACK_URL, STORAGE_S3_NAME, STORAGE_S3_REGION, STORAGE_S3_ACCESS_KEY_ID,
STORAGE_S3_SECRET_ACCESS_KEY, PG_SAAS_PASSWORD (rôle `twenty` de pg-saas), REDIS_PASSWORD (hexadécimal : il entre dans
REDIS_URL).

Les clés facultatives (HUB_API_SECRET_NEXT, HUB_OIDC_*, HUB_MAIL_CRM_*) peuvent manquer, comme dans la Variable.
Le worker ne reçoit qu'une liste fermée de ces clés (`valeurs-prod.yaml`), comme sous Nomad : pas de clé du Hub.

## `crm-staging-app` (staging, depuis `nomad/jobs/crm-staging`)
APP_SECRET, HUB_API_SECRET, HUB_OIDC_CLIENT_ID, HUB_OIDC_CLIENT_SECRET, HUB_OIDC_ISSUER, HUB_MAIL_CRM_CLIENT_ID,
HUB_MAIL_CRM_CLIENT_SECRET, STORAGE_S3_NAME, STORAGE_S3_REGION, STORAGE_S3_ACCESS_KEY_ID, STORAGE_S3_SECRET_ACCESS_KEY,
REDIS_PASSWORD.

REDIS_PASSWORD n'existe pas dans la Variable : sous Nomad, il est dérivé de POSTGRES_PASSWORD
(`sha256Hex("crm-redis-" + POSTGRES_PASSWORD)`). Le Redis de k8s part vide : une valeur neuve en hexadécimal suffit.
POSTGRES_PASSWORD de la Variable ne sert plus (la base staging devient la grappe CloudNativePG ci-dessous).

## `veridian-ia-identite` (prod et staging, depuis la Variable partagée `veridian/ia-identite`)
`secret` (devient VERIDIAN_IA_IDENTITE_SECRET), `cle_instance` (entre dans AI_PROVIDERS).

## `pg-saas-ca` (prod, plateforme)
Certificat de l'AC de pg-saas : seule la clé `ca.crt` est montée (`/ac/ca.crt`, `cles: [ca.crt]`). La copie posée dans
le namespace ne doit de toute façon porter que `ca.crt` : le secret que CloudNativePG crée dans `bases` porte aussi `ca.key`.

## Base staging : petite grappe CloudNativePG (à poser par la session infra)
- 1 instance, PostgreSQL 16 ou plus, base `twenty`, propriétaire `twenty` (bootstrap `initdb`). Base neuve : la migration
  (`crm-migrer`) la remplit au premier déploiement (`yarn database:init:prod`). Aucune donnée client.
- Taille : sous Nomad, 128 Mo de mémoire réservée et 768 Mo au plus ; 5 Gi de disque suffisent.
- Hôte lu par le CRM : `crm-staging-pg.bases.svc:5432` (un nom par app, contrat), TLS vérifié (`sslmode=verify-full`) :
  le certificat servi doit porter ce nom en SAN.
- `crm-staging-pg` (namespace `crm-staging`) : clé `password` du rôle `twenty`.
- `crm-staging-pg-ac` (namespace `crm-staging`) : la seule clé `ca.crt` de l'AC de la grappe (le secret `<grappe>-ca` de
  CloudNativePG porte aussi `ca.key`, à ne pas recopier).

## Base prod
Base `twenty`, rôle `twenty`, sur `crm-pg.bases.svc:5432` (un nom par app : Nomad, puis k3s), TLS vérifié : le certificat
servi doit porter `crm-pg.bases.svc` en SAN, y compris tant qu'il vise le pg-saas de Nomad (SAN actuel : `172.26.64.1`). Budget de connexions inchangé : pool de 8 par
exemplaire du serveur, 4 pour le worker et la migration.
