# crm : Twenty v2.56.1 en production, jumeau de crm-staging (VERIDIAN-PATCHES.md).
# Base : pg-saas (entrée fixe du bridge Nomad), base twenty. Redis : groupe `redis` de ce job, sur le tailnet
# de ovh-prod, volume /opt/veridian-prod/crm/redis. REDIS_URL et PG_DATABASE_URL sont posés en dur :
# aucune course au rendu d'un nomadService (cause de la bascule annulée du 09/11/2026).
# La tâche `attente-dependances` (prestart) attend la base et Redis avant le serveur et le worker. Elle remplace
# l'entrypoint de l'image : sinon /app/entrypoint.sh lancerait les migrations en parallèle du serveur.
#
# Secrets (Nomad var nomad/jobs/crm) : APP_SECRET, HUB_API_SECRET, PG_SAAS_PASSWORD, REDIS_PASSWORD.
# Volume à créer une fois sur le nœud du groupe redis (les fichiers sont sur Garage depuis le 30/11/2026) :
#   sudo install -d -o 999 -g 999 /opt/veridian-prod/crm/redis

variable "noeud_provider" {
  type        = string
  default     = "ovh-prod"
  description = "meta.provider du nœud : celui qui porte le volume Redis et l'entrée pg-saas."
}

variable "image_tag" {
  type    = string
  default = "staging-96eda94" # 09/12/2026 : unzipper 0.12.5 (CVE-2026-59972), CI verte
}

# Adresses fixes. Aucune ne vient d'un nomadService : le gabarit se rend sans attendre l'enregistrement.
variable "pg_hote" {
  type    = string
  default = "172.26.64.1"
}

variable "pg_port" {
  type    = number
  default = 15432
}

variable "pg_base" {
  type    = string
  default = "twenty"
}

variable "redis_hote" {
  type    = string
  default = "100.88.202.29" # adresse tailnet de ovh-prod
}

variable "redis_port" {
  type    = number
  default = 16381
}

job "crm" {
  datacenters = ["veridian-eu"]
  type        = "service"
  priority    = 80

  # Une instance (parente, 27/11/2026 19:55Z) : deux copies sur le même nœud ne tenaient aucune zone et bloquaient le canari du
  # Hub. Seconde copie sur app-01 au lot D (stockage objet Garage) ; dérogation CIBLE-INSTANCE : LINT-JOB-EXCEPTIONS.tsv.
  # Sessions JWT, caches workspace et verrous en Redis : rien ne vit en mémoire d'un process. Crons : worker seul.
  # Migrations : au démarrage du serveur, mais la mise à jour roulante ne démarre qu'un exemplaire à la fois.
  group "stack" {
    count          = 2
    # Annonce du changement de tags Traefik (fiche 34, déploiement 1 sur 2), au groupe seul : une meta de job
    # entrerait dans l'environnement de redis et du worker et les recréerait.
    meta {
      veridian_tags_canari_annonce = "50b69623bc3cd7dd"
      # Rotation de la clé Hub <-> CRM (12/12/2026, étape c) : recrée les serveurs pour qu'ils lisent la nouvelle clé.
      veridian_rotation_hmac = "2026-12-12-c"
    }
    shutdown_delay = "30s" # plus haut que 5-10 s demandé par l'infra : Traefik doit retirer l'exemplaire avant qu'il tombe

    # Deux copies sur deux zones (30/11/2026, après le lot D : fichiers sur Garage), comme le Hub : mise à jour une copie
    # à la fois, l'autre sert pendant ce temps ; pas de canari, donc pas de troisième copie à placer.
    update {
      max_parallel      = 1
      canary            = 0
      min_healthy_time  = "30s"
      healthy_deadline  = "20m"
      progress_deadline = "30m"
      auto_revert       = true
    }

    # Nœuds d'application (ovh-prod, app-01) : l'entrée pg-saas 172.26.64.1:15432 existe sur les deux (VER-270), Redis du
    # CRM joint par le tailnet. Une copie par zone.
    constraint {
      attribute = "${meta.role}"
      operator  = "set_contains"
      value     = "app"
    }

    constraint {
      attribute = "${meta.zone}"
      operator  = "distinct_property"
    }

    reschedule {
      attempts  = 0
      unlimited = false
    }

    restart {
      attempts = 10
      interval = "10m"
      delay    = "2s" # retour après plantage : 5,8 s contre 26 s mesurés sur le CMS (parente, 09/11/2026)
      mode     = "delay"
    }

    network {
      mode = "bridge"
      port "http" {
        to           = 3000
        host_network = "tailscale"
      }
    }

    service {
      name     = "crm"
      provider = "nomad"
      port     = "http"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.crm.rule=Host(`crm.app.veridian.site`) || HostRegexp(`^[a-z0-9-]+\\.crm\\.app\\.veridian\\.site$`)",
        "traefik.http.routers.crm.entrypoints=websecure",
        "traefik.http.routers.crm.tls.certresolver=letsencrypt",
        "traefik.http.routers.crm.tls.domains[0].main=crm.app.veridian.site",
        "traefik.http.routers.crm.tls.domains[0].sans=*.crm.app.veridian.site",
        "traefik.http.routers.crm.middlewares=retry-idempotent@file", # en dernier : rejoue GET/HEAD seulement (fiche 34)
        # 30/11/2026 : front servi brut (index.js 1,16 Mo sans gzip) et en max-age=0 ; compression Traefik sur /assets/ (router neuf : le router crm ne change pas, garde canari),
        # et cache immuable d'un an sur /assets/ (noms à empreinte Vite).
        # 21/12/2026 : X-Robots-Tag noindex (Search Console : pages d'app indexées en double). Routeur AJOUTÉ sous un
        # nouveau nom (nomad-veridian scripts/garde-tags-canari.py : jamais modifier un nom existant quand count >= 2),
        # même règle et mêmes middlewares que `crm`, priorité 90 : devant `crm` (85 = longueur de sa règle), derrière
        # `crm-assets` (114).
        "traefik.http.middlewares.crm-noindex.headers.customresponseheaders.X-Robots-Tag=noindex, nofollow",
        "traefik.http.routers.crm-ui.rule=Host(`crm.app.veridian.site`) || HostRegexp(`^[a-z0-9-]+\\.crm\\.app\\.veridian\\.site$`)",
        "traefik.http.routers.crm-ui.priority=90",
        "traefik.http.routers.crm-ui.service=crm",
        "traefik.http.routers.crm-ui.entrypoints=websecure",
        "traefik.http.routers.crm-ui.tls.certresolver=letsencrypt",
        "traefik.http.routers.crm-ui.tls.domains[0].main=crm.app.veridian.site",
        "traefik.http.routers.crm-ui.tls.domains[0].sans=*.crm.app.veridian.site",
        "traefik.http.routers.crm-ui.middlewares=crm-noindex,retry-idempotent@file", # retry en dernier (fiche 34)
        "traefik.http.middlewares.crm-compress.compress=true",
        "traefik.http.middlewares.crm-assets-cache.headers.customresponseheaders.Cache-Control=public, max-age=31536000, immutable",
        "traefik.http.routers.crm-assets.rule=(Host(`crm.app.veridian.site`) || HostRegexp(`^[a-z0-9-]+\\.crm\\.app\\.veridian\\.site$`)) && PathPrefix(`/assets/`)",
        "traefik.http.routers.crm-assets.service=crm",
        "traefik.http.routers.crm-assets.middlewares=crm-compress,crm-assets-cache,retry-idempotent@file",
        "traefik.http.routers.crm-assets.entrypoints=websecure",
        "traefik.http.routers.crm-assets.tls.certresolver=letsencrypt",
        "traefik.http.routers.crm-assets.tls.domains[0].main=crm.app.veridian.site",
        "traefik.http.routers.crm-assets.tls.domains[0].sans=*.crm.app.veridian.site", # en dernier : rejoue GET/HEAD seulement (fiche 34)
        # Ne pas changer ces tags dans un déploiement ordinaire (voir hub.nomad.hcl). Délai 1 s → 3 s le 09/11/2026
        # (déploiement annoncé, parente) : sous 50 utilisateurs /healthz dépassait 1 s, Traefik retirait la seule instance.
        "traefik.http.services.crm.loadbalancer.healthcheck.path=/healthz",
        "traefik.http.services.crm.loadbalancer.healthcheck.interval=5s",
        "traefik.http.services.crm.loadbalancer.healthcheck.timeout=2s",
      ]
      check {
        name     = "vivacite"
        type     = "http"
        path     = "/healthz"
        interval = "20s"
        timeout  = "5s"
        check_restart {
          limit = 30
          grace = "15m"
        }
      }
      # Base joignable (09/11/2026) : /healthz ne la lit pas. Ce check sort l'instance de la rotation Traefik pendant
      # une bascule pg-saas sans la tuer (pas de check_restart : une base absente ne fait pas redémarrer en boucle).
      check {
        name     = "base"
        type     = "http"
        path     = "/healthz/base"
        interval = "5s"
        timeout  = "3s"
      }
    }

    task "crm-attente-dependances" {
      driver = "docker"
      lifecycle {
        hook    = "prestart"
        sidecar = false
      }
      user   = "1000"
      template {
        destination = "secrets/attente.env"
        perms       = "600"
        env         = true
        data        = <<EOH
ATTENTE_PG_HOTE=${var.pg_hote}
ATTENTE_PG_PORT=${var.pg_port}
ATTENTE_REDIS_HOTE=${var.redis_hote}
ATTENTE_REDIS_PORT=${var.redis_port}
EOH
      }
      config {
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "crm"
        }
        security_opt = ["no-new-privileges:true"]
        cap_drop     = ["ALL"]
        image        = "ghcr.io/christ-roy/veridian-crm:${var.image_tag}"
        entrypoint   = ["node"]
        args = ["-e", "const n=require('net');const t=(h,p)=>new Promise(r=>{const s=n.connect(+p,h);s.setTimeout(3000);s.once('connect',()=>{s.destroy();r(true)});s.once('error',()=>{s.destroy();r(false)});s.once('timeout',()=>{s.destroy();r(false)})});(async()=>{for(let i=0;i<300;i++){if(await t(process.env.ATTENTE_PG_HOTE,process.env.ATTENTE_PG_PORT)&&await t(process.env.ATTENTE_REDIS_HOTE,process.env.ATTENTE_REDIS_PORT)){console.log('base et redis joignables');process.exit(0)}await new Promise(r=>setTimeout(r,2000))}console.log('base ou redis injoignable apres 10 min');process.exit(1)})()"]
      }
      resources {
        cpu        = 100
        memory     = 64
        memory_max = 128
      }
    }

    task "crm-server" {
      driver = "docker"
      user   = "1000"
      config {
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "crm"
        }
        security_opt = ["no-new-privileges:true"]
        cap_drop     = ["ALL"]
        image        = "ghcr.io/christ-roy/veridian-crm:${var.image_tag}"
        ports        = ["http"]
      }
      template {
        destination = "secrets/server.env"
        perms       = "600"
        env         = true
        change_mode = "noop"
        data        = <<EOH
NODE_PORT=3000
# Traefik joint le serveur par le tailnet : sans lui dans TRUST_PROXY, X-Forwarded-Proto est ignoré, le serveur se croit
# en http et refuse le cookie de session à l'origine https (connexion par le Hub cassée, mesuré le 08/11/2026).
TRUST_PROXY=loopback, linklocal, uniquelocal, 100.64.0.0/10
SERVER_URL=https://crm.app.veridian.site
FRONTEND_URL=https://crm.app.veridian.site
IS_MULTIWORKSPACE_ENABLED=true
# Crons : enregistrés par le worker (unique). Deux serveurs qui les enregistrent en parallèle se gêneraient.
DISABLE_CRON_JOBS_REGISTRATION=true
DEFAULT_SUBDOMAIN=app
IS_BILLING_ENABLED=false
IS_WORKSPACE_CREATION_LIMITED_TO_SERVER_ADMINS=false
AUTH_PASSWORD_ENABLED=false
AUTH_MICROSOFT_ENABLED=false
HUB_URL=https://app.veridian.site
# Administrateurs d'instance par identité du Hub (25/11/2026) : jamais d'adresse dans ce dépôt public.
# Avant de changer l'une des deux listes : scripts/ci/admins-instance.py prod
HUB_SERVER_ADMIN_HUB_USER_IDS=53245ae1-6bf8-4ec6-870f-32d75b7c0281
TELEMETRY_ENABLED=false
# IA (VER-203, 23/11/2026) : seul fournisseur « veridian » = le Hub (https://app.veridian.site/api/ia/v1), routé vers
# le moteur de chaque utilisateur ; chaque appel au modèle porte une identité signée (Variable partagée
# veridian/ia-identite : secret et cle_instance, lue par crm, crm-staging et hub). Retour arrière : VERIDIAN_AI_DISABLED=true.
VERIDIAN_AI_DISABLED=false
VERIDIAN_IA_FOURNISSEUR=veridian
IS_CONFIG_VARIABLES_IN_DB_ENABLED=false
# Budget de connexions pg-saas (parente, 09/11/2026) : 8 par pool, 2 pools (cœur, workspace).
PG_POOL_MAX_CONNECTIONS=8
PG_POOL_IDLE_TIMEOUT_MS=60000
# Porte MCP du Hub (CONTRAT-MCP) : JWT ES256 du Hub, aud = l'URL inscrite au registre du Hub.
VERIDIAN_HUB_MCP_ISSUER=https://app.veridian.site
VERIDIAN_HUB_MCP_AUDIENCE=https://crm.app.veridian.site/mcp
MARKETPLACE_CATALOG_SYNC_CRON_ENABLED=false
# Grâce avant destruction d'un espace supprimé : 104 - 14 = 90 jours, comme le Hub (25/11/2026).
WORKSPACE_INACTIVE_DAYS_BEFORE_DELETION=104
AUTH_GOOGLE_ENABLED=false
MESSAGING_PROVIDER_GMAIL_ENABLED=false
# Parente (19/12/2026) : connexion Google NATIVE coupée (lecture Gmail et agenda) : son client est en mode test chez Google,
# jetons morts à 7 jours (mesuré). Lecture par IMAP, envoi par le Hub (VER-296) ; retour quand la CASA passera par le Hub.
CALENDAR_PROVIDER_GOOGLE_ENABLED=false
# Fonctions des apps (ROB-235, 18/11/2026) : LOCAL, mais seules s'exécutent les apps des couples
# <workspaceId>:<appUniversalId> listés (garde du fork, veridian-coupures). Vide = rien ne s'exécute.
# Aujourd'hui : veridian-4 + Google Meet, Chantier (22/11), Assistant (VER-203 : routes des fils de l'IA), Liaisons (VER-246, 24/11) ; espace de test Hub e2e-sso-…-int1 + Liaisons, à retirer après l'épreuve. Arnaud Capitaine : aucune fonction serveur (Liaisons passe en app de base). Exécuteur isolé pour les clients : ROB-237.
LOGIC_FUNCTION_TYPE=LOCAL
VERIDIAN_LOGIC_FUNCTION_ALLOW=38627be0-428f-4924-aa67-4a35884ba7b4:65f44458-3dde-49de-9b19-c52b60b5d1e8,38627be0-428f-4924-aa67-4a35884ba7b4:26679b6d-2464-436e-81f8-ae68059bb8d3,38627be0-428f-4924-aa67-4a35884ba7b4:1a1ab23e-60e5-4eca-be1f-718c96055c79
# Publication de code d'app (30/11/2026, chasse RCE) : seul le jeton d'éditeur (id de clé, coffre *_EDITEUR_API_KEY) dépose
# un tarball ou synchronise ; clés Admin des agents, sessions, emprunt et OAuth refusés. Vide : personne ne publie.
VERIDIAN_APP_EDITOR_API_KEY_IDS=559243ac-f7d1-46e5-b7bb-0698ced226ed
# Installation des apps publiées (VER-173, 22/11/2026) : seuls les couples <workspaceId>:<appUniversalId> listés
# installent ou mettent à jour (garde du fork, veridian-coupures). Vide = tout refusé ; un espace jetable y compris.
# Aujourd'hui : veridian-4 + Chantier, Dossiers, Google Meet, Infra, Prospection, Téléphonie, Assistant (VER-203), Liaisons (VER-246) ; espace de test Hub e2e-sso-…-int1 + Liaisons, à retirer après l'épreuve ; Arnaud Capitaine (dashing-pink-hedgehog) + Téléphonie, Dossiers, Prospection (26/11, Robert).
VERIDIAN_APP_INSTALL_ALLOW=38627be0-428f-4924-aa67-4a35884ba7b4:26679b6d-2464-436e-81f8-ae68059bb8d3,38627be0-428f-4924-aa67-4a35884ba7b4:dccc9944-ddb7-4019-a95d-ec27679f70ba,38627be0-428f-4924-aa67-4a35884ba7b4:65f44458-3dde-49de-9b19-c52b60b5d1e8,38627be0-428f-4924-aa67-4a35884ba7b4:14a0c2a0-aed9-44bf-9dfc-037dc5369c73,38627be0-428f-4924-aa67-4a35884ba7b4:b6f0d2e4-8a51-4c3e-9f27-1d6a4b8c0e52,38627be0-428f-4924-aa67-4a35884ba7b4:e3df4b02-559e-4624-b985-3fd49cfd1725,38627be0-428f-4924-aa67-4a35884ba7b4:f7baf702-cc85-4d4a-a3f2-0ceb42516d68,38627be0-428f-4924-aa67-4a35884ba7b4:1a1ab23e-60e5-4eca-be1f-718c96055c79,91f24fc3-1d57-4b31-a6dd-f706f59ca4de:e3df4b02-559e-4624-b985-3fd49cfd1725,91f24fc3-1d57-4b31-a6dd-f706f59ca4de:dccc9944-ddb7-4019-a95d-ec27679f70ba,91f24fc3-1d57-4b31-a6dd-f706f59ca4de:b6f0d2e4-8a51-4c3e-9f27-1d6a4b8c0e52
# Apps de base (27/11/2026 : Liaisons, Dossiers, Téléphonie) : posées à la création de chaque espace, ouvertes partout sauf aux espaces
# clients existants listés en exclusion (décision de Robert attendue). Arnaud Capitaine (91f24fc3) sorti de l'exclusion le 26/11 (Robert).
VERIDIAN_EDITOR_WORKSPACE_IDS=38627be0-428f-4924-aa67-4a35884ba7b4
VERIDIAN_BASE_APPS=38627be0-428f-4924-aa67-4a35884ba7b4:1a1ab23e-60e5-4eca-be1f-718c96055c79,38627be0-428f-4924-aa67-4a35884ba7b4:dccc9944-ddb7-4019-a95d-ec27679f70ba,38627be0-428f-4924-aa67-4a35884ba7b4:e3df4b02-559e-4624-b985-3fd49cfd1725
VERIDIAN_BASE_APPS_EXCLUDE=
# CORS (26/11/2026) : une origine hors liste ne reçoit plus « * » (rien de Veridian n'appelle d'ailleurs).
VERIDIAN_CORS_STRICT=true
VERIDIAN_CSP=enforce
VERIDIAN_CATALOGUE=1a1ab23e-60e5-4eca-be1f-718c96055c79:liste,58a58b5a-8a63-441b-b314-996221f309dd:liste,65f44458-3dde-49de-9b19-c52b60b5d1e8:liste,dccc9944-ddb7-4019-a95d-ec27679f70ba:liste,e3df4b02-559e-4624-b985-3fd49cfd1725:liste
EMAIL_DRIVER=logger
# Lot D (30/11/2026) : fichiers sur Garage (S3, 3 zones), bucket crm, copiés du volume local puis passe différentielle ; passerelle saine lue par le service Nomad garage-s3 ; retour : STORAGE_TYPE=local (volume gardé).
STORAGE_TYPE=S_3
PGUSER=twenty
PGDATABASE=${var.pg_base}
PGHOST=${var.pg_hote}
PGPORT=${var.pg_port}
{{ with nomadVar "nomad/jobs/crm" }}
AUTH_GOOGLE_CLIENT_ID={{ .AUTH_GOOGLE_CLIENT_ID }}
AUTH_GOOGLE_CLIENT_SECRET={{ .AUTH_GOOGLE_CLIENT_SECRET }}
AUTH_GOOGLE_APIS_CALLBACK_URL={{ .AUTH_GOOGLE_APIS_CALLBACK_URL }}
APP_SECRET={{ .APP_SECRET }}
STORAGE_S3_ENDPOINT={{ range $i, $s := nomadService "garage-s3" }}{{ if eq $i 0 }}http://{{ $s.Address }}:{{ $s.Port }}{{ end }}{{ end }}
STORAGE_S3_NAME={{ .STORAGE_S3_NAME }}
STORAGE_S3_REGION={{ .STORAGE_S3_REGION }}
STORAGE_S3_ACCESS_KEY_ID={{ .STORAGE_S3_ACCESS_KEY_ID }}
STORAGE_S3_SECRET_ACCESS_KEY={{ .STORAGE_S3_SECRET_ACCESS_KEY }}
HUB_API_SECRET={{ .HUB_API_SECRET }}
# Rotation de la clé Hub <-> CRM (12/12/2026) : pendant la bascule, le CRM accepte aussi HUB_API_SECRET_NEXT. Absente : rien.
{{ if .HUB_API_SECRET_NEXT }}HUB_API_SECRET_NEXT={{ .HUB_API_SECRET_NEXT }}{{ end }}
# VER-275 (11/12/2026) : fournisseur OIDC du Hub. Posées dans nomad/jobs/crm (client prod crm-MIptM8xJVYFa). Absentes,
# le bouton retombe sur le rebond HMAC (CONTRAT-HUB §6bis.8) : aucune coupure. Pas de client staging.
{{ if .HUB_OIDC_CLIENT_ID }}HUB_OIDC_CLIENT_ID={{ .HUB_OIDC_CLIENT_ID }}{{ end }}
{{ if .HUB_OIDC_CLIENT_SECRET }}HUB_OIDC_CLIENT_SECRET={{ .HUB_OIDC_CLIENT_SECRET }}{{ end }}
{{ if .HUB_OIDC_ISSUER }}HUB_OIDC_ISSUER={{ .HUB_OIDC_ISSUER }}{{ end }}
# VER-296 (19/12/2026) : envoi Gmail par le Hub (CONTRAT-MAIL §4.1), compte de service plateforme `crm-mail` (mail:envoi, Variables HUB_MAIL_CRM_*). Absentes,
# « Relier une boîte Gmail » répond « pas disponible » et rien d'autre ne change.
{{ if .HUB_MAIL_CRM_CLIENT_ID }}HUB_MAIL_CLIENT_ID={{ .HUB_MAIL_CRM_CLIENT_ID }}{{ end }}
{{ if .HUB_MAIL_CRM_CLIENT_SECRET }}HUB_MAIL_CLIENT_SECRET={{ .HUB_MAIL_CRM_CLIENT_SECRET }}{{ end }}
# VER-264 (29/11/2026) : seule la signature v2 du Hub passe ; aucun appel v1 en prod depuis le 27/11 11:59Z (Loki).
VERIDIAN_HMAC_REQUIRE_V2=true
# VER-283 (12/12/2026) : compte de service du Hub (bastion, CONTRAT-CLI §6.5). Un jeton ES256 d'audience crm ouvre les routes
# d'administration, jamais issue-magic-link. Retour : HUB_SERVICE_ENABLED=false.
HUB_SERVICE_ENABLED=true
HUB_SERVICE_ISSUER=https://app.veridian.site
HUB_SERVICE_JWKS_URL=https://app.veridian.site/.well-known/jwks.json
# VER-275 (12/12/2026) : le CRM entre par l'OIDC du Hub (APPS_OIDC) ; issue-magic-link ne sert plus que l'emprunt
# (CONTRAT-HUB §6bis.8.3), l'entrée ordinaire reçoit 410 rebond_coupe. Retour : retirer cette ligne et redéployer.
VERIDIAN_REBOND_COUPE=true
PGPASSWORD={{ .PG_SAAS_PASSWORD }}
PG_DATABASE_URL=postgres://twenty:{{ .PG_SAAS_PASSWORD }}@${var.pg_hote}:${var.pg_port}/${var.pg_base}?sslmode=verify-full&sslrootcert=/secrets/pg-saas-ac.crt
REDIS_URL=redis://:{{ .REDIS_PASSWORD }}@${var.redis_hote}:${var.redis_port}
{{ end }}
{{ with nomadVar "veridian/ia-identite" }}
VERIDIAN_IA_IDENTITE_SECRET={{ .secret }}
AI_PROVIDERS='{"veridian":{"npm":"@ai-sdk/openai-compatible","name":"veridian","label":"Veridian","baseUrl":"https://app.veridian.site/api/ia/v1","apiKey":"{{ .cle_instance }}","models":[{"name":"veridian-auto","label":"Assistant Veridian","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"claude-opus","label":"Claude Opus","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"claude-sonnet","label":"Claude Sonnet","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"claude-haiku","label":"Claude Haiku","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"gpt","label":"GPT","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"mistral-large","label":"Mistral Large","contextWindowTokens":200000,"maxOutputTokens":8192}]}}'
{{ end }}
EOH
      }
      # 22/12/2026 (CASA Config 4, nomad-veridian fiche 58) : certificat de l'AC interne de pg-saas (aucun secret), lu dans
      # pki/pg-saas-ac-publique (politiques crm-server-lit-ac-pg-saas, crm-worker-lit-ac-pg-saas) : TLS verifie (verify-full).
      template {
        data        = <<EOH
{{ with nomadVar "pki/pg-saas-ac-publique" }}{{ .ca_crt }}{{ end }}
EOH
        destination = "secrets/pg-saas-ac.crt"
        perms       = "644"
        change_mode = "restart"
      }
      resources {
        cpu        = 1000
        memory     = 1088
        memory_max = 1800
      }
    }
  }

  # Le worker n'a ni port ni service : hors canari (infra, 08/11/2026), il redémarre seul pendant la bascule du serveur.
  # La file Redis garde les tâches le temps de son démarrage.
  group "worker" {
    count = 1

    # Bridge Nomad, comme le serveur : l entrée pg-saas n est joignable que depuis ce réseau.
    network {
      mode = "bridge"
    }

    update {
      max_parallel      = 1
      canary            = 0
      health_check      = "task_states"
      min_healthy_time  = "30s"
      healthy_deadline  = "20m"
      progress_deadline = "30m"
      auto_revert       = true
    }

    # 11/12/2026 : plus de volume local (fichiers sur Garage depuis le 30/11, dernier fichier local écrit le 30/11 01:03,
    # aucun depuis) : le worker suit la règle des nœuds d'application, comme le stack. Redis joint par le tailnet.
    constraint {
      attribute = "${meta.role}"
      operator  = "set_contains"
      value     = "app"
    }

    # Préférence, pas épinglage : ovh-prod en temps normal (app-01 porte le Hub et passait PLEIN au scheduler avec le
    # worker, 11/12 20:11), app-01 seulement si ovh-prod manque.
    affinity {
      attribute = "${meta.provider}"
      value     = var.noeud_provider
      weight    = 100
    }

    reschedule {
      attempts  = 0
      unlimited = false
    }

    restart {
      attempts = 10
      interval = "10m"
      delay    = "2s"
      mode     = "delay"
    }

    task "crm-attente-dependances" {
      driver = "docker"
      lifecycle {
        hook    = "prestart"
        sidecar = false
      }
      user   = "1000"
      template {
        destination = "secrets/attente.env"
        perms       = "600"
        env         = true
        data        = <<EOH
ATTENTE_PG_HOTE=${var.pg_hote}
ATTENTE_PG_PORT=${var.pg_port}
ATTENTE_REDIS_HOTE=${var.redis_hote}
ATTENTE_REDIS_PORT=${var.redis_port}
EOH
      }
      config {
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "crm"
        }
        security_opt = ["no-new-privileges:true"]
        cap_drop     = ["ALL"]
        image        = "ghcr.io/christ-roy/veridian-crm:${var.image_tag}"
        entrypoint   = ["node"]
        args = ["-e", "const n=require('net');const t=(h,p)=>new Promise(r=>{const s=n.connect(+p,h);s.setTimeout(3000);s.once('connect',()=>{s.destroy();r(true)});s.once('error',()=>{s.destroy();r(false)});s.once('timeout',()=>{s.destroy();r(false)})});(async()=>{for(let i=0;i<300;i++){if(await t(process.env.ATTENTE_PG_HOTE,process.env.ATTENTE_PG_PORT)&&await t(process.env.ATTENTE_REDIS_HOTE,process.env.ATTENTE_REDIS_PORT)){console.log('base et redis joignables');process.exit(0)}await new Promise(r=>setTimeout(r,2000))}console.log('base ou redis injoignable apres 10 min');process.exit(1)})()"]
      }
      resources {
        cpu        = 100
        memory     = 64
        memory_max = 128
      }
    }

    task "crm-worker" {
      driver = "docker"
      user   = "1000"
      config {
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "crm"
        }
        security_opt = ["no-new-privileges:true"]
        cap_drop     = ["ALL"]
        image        = "ghcr.io/christ-roy/veridian-crm:${var.image_tag}"
        command      = "yarn"
        args         = ["worker:prod"]
      }
      template {
        destination = "secrets/worker.env"
        perms       = "600"
        env         = true
        change_mode = "noop"
        data        = <<EOH
SERVER_URL=https://crm.app.veridian.site
FRONTEND_URL=https://crm.app.veridian.site
IS_MULTIWORKSPACE_ENABLED=true
DEFAULT_SUBDOMAIN=app
IS_BILLING_ENABLED=false
TELEMETRY_ENABLED=false
# IA (VER-203, 23/11/2026) : seul fournisseur « veridian » = le Hub (https://app.veridian.site/api/ia/v1), routé vers
# le moteur de chaque utilisateur ; chaque appel au modèle porte une identité signée (Variable partagée
# veridian/ia-identite : secret et cle_instance, lue par crm, crm-staging et hub). Retour arrière : VERIDIAN_AI_DISABLED=true.
VERIDIAN_AI_DISABLED=false
VERIDIAN_IA_FOURNISSEUR=veridian
IS_CONFIG_VARIABLES_IN_DB_ENABLED=false
# Budget de connexions pg-saas (parente, 09/11/2026) : 4 par pool, 2 pools (cœur, workspace).
PG_POOL_MAX_CONNECTIONS=4
PG_POOL_IDLE_TIMEOUT_MS=60000
MARKETPLACE_CATALOG_SYNC_CRON_ENABLED=false
# Grâce avant destruction d'un espace supprimé : 104 - 14 = 90 jours, comme le Hub (25/11/2026).
WORKSPACE_INACTIVE_DAYS_BEFORE_DELETION=104
EMAIL_DRIVER=logger
# Lot D (30/11/2026) : fichiers sur Garage (S3, 3 zones), bucket crm, copiés du volume local puis passe différentielle ; passerelle saine lue par le service Nomad garage-s3 ; retour : STORAGE_TYPE=local (volume gardé).
STORAGE_TYPE=S_3
# Parente (19/12/2026) : connexion Google NATIVE coupée (lecture Gmail et agenda) : son client est en mode test chez Google,
# jetons morts à 7 jours (mesuré). Lecture par IMAP, envoi par le Hub (VER-296) ; retour quand la CASA passera par le Hub.
CALENDAR_PROVIDER_GOOGLE_ENABLED=false
# Fonctions des apps (ROB-235, 18/11/2026) : LOCAL, mais seules s'exécutent les apps des couples
# <workspaceId>:<appUniversalId> listés (garde du fork, veridian-coupures). Vide = rien ne s'exécute.
# Aujourd'hui : veridian-4 + Google Meet, Chantier (22/11), Assistant (VER-203 : routes des fils de l'IA), Liaisons (VER-246, 24/11) ; espace de test Hub e2e-sso-…-int1 + Liaisons, à retirer après l'épreuve. Arnaud Capitaine : aucune fonction serveur (Liaisons passe en app de base). Exécuteur isolé pour les clients : ROB-237.
LOGIC_FUNCTION_TYPE=LOCAL
VERIDIAN_LOGIC_FUNCTION_ALLOW=38627be0-428f-4924-aa67-4a35884ba7b4:65f44458-3dde-49de-9b19-c52b60b5d1e8,38627be0-428f-4924-aa67-4a35884ba7b4:26679b6d-2464-436e-81f8-ae68059bb8d3,38627be0-428f-4924-aa67-4a35884ba7b4:1a1ab23e-60e5-4eca-be1f-718c96055c79
# Publication de code d'app (30/11/2026, chasse RCE) : seul le jeton d'éditeur (id de clé, coffre *_EDITEUR_API_KEY) dépose
# un tarball ou synchronise ; clés Admin des agents, sessions, emprunt et OAuth refusés. Vide : personne ne publie.
VERIDIAN_APP_EDITOR_API_KEY_IDS=559243ac-f7d1-46e5-b7bb-0698ced226ed
# Installation des apps publiées (VER-173, 22/11/2026) : seuls les couples <workspaceId>:<appUniversalId> listés
# installent ou mettent à jour (garde du fork, veridian-coupures). Vide = tout refusé ; un espace jetable y compris.
# Aujourd'hui : veridian-4 + Chantier, Dossiers, Google Meet, Infra, Prospection, Téléphonie, Assistant (VER-203), Liaisons (VER-246) ; espace de test Hub e2e-sso-…-int1 + Liaisons, à retirer après l'épreuve ; Arnaud Capitaine (dashing-pink-hedgehog) + Téléphonie, Dossiers, Prospection (26/11, Robert).
VERIDIAN_APP_INSTALL_ALLOW=38627be0-428f-4924-aa67-4a35884ba7b4:26679b6d-2464-436e-81f8-ae68059bb8d3,38627be0-428f-4924-aa67-4a35884ba7b4:dccc9944-ddb7-4019-a95d-ec27679f70ba,38627be0-428f-4924-aa67-4a35884ba7b4:65f44458-3dde-49de-9b19-c52b60b5d1e8,38627be0-428f-4924-aa67-4a35884ba7b4:14a0c2a0-aed9-44bf-9dfc-037dc5369c73,38627be0-428f-4924-aa67-4a35884ba7b4:b6f0d2e4-8a51-4c3e-9f27-1d6a4b8c0e52,38627be0-428f-4924-aa67-4a35884ba7b4:e3df4b02-559e-4624-b985-3fd49cfd1725,38627be0-428f-4924-aa67-4a35884ba7b4:f7baf702-cc85-4d4a-a3f2-0ceb42516d68,38627be0-428f-4924-aa67-4a35884ba7b4:1a1ab23e-60e5-4eca-be1f-718c96055c79,91f24fc3-1d57-4b31-a6dd-f706f59ca4de:e3df4b02-559e-4624-b985-3fd49cfd1725,91f24fc3-1d57-4b31-a6dd-f706f59ca4de:dccc9944-ddb7-4019-a95d-ec27679f70ba,91f24fc3-1d57-4b31-a6dd-f706f59ca4de:b6f0d2e4-8a51-4c3e-9f27-1d6a4b8c0e52
# Apps de base (27/11/2026 : Liaisons, Dossiers, Téléphonie) : posées à la création de chaque espace, ouvertes partout sauf aux espaces
# clients existants listés en exclusion (décision de Robert attendue). Arnaud Capitaine (91f24fc3) sorti de l'exclusion le 26/11 (Robert).
VERIDIAN_EDITOR_WORKSPACE_IDS=38627be0-428f-4924-aa67-4a35884ba7b4
VERIDIAN_BASE_APPS=38627be0-428f-4924-aa67-4a35884ba7b4:1a1ab23e-60e5-4eca-be1f-718c96055c79,38627be0-428f-4924-aa67-4a35884ba7b4:dccc9944-ddb7-4019-a95d-ec27679f70ba,38627be0-428f-4924-aa67-4a35884ba7b4:e3df4b02-559e-4624-b985-3fd49cfd1725
VERIDIAN_BASE_APPS_EXCLUDE=
# CORS (26/11/2026) : une origine hors liste ne reçoit plus « * » (rien de Veridian n'appelle d'ailleurs).
VERIDIAN_CORS_STRICT=true
VERIDIAN_CSP=enforce
VERIDIAN_CATALOGUE=1a1ab23e-60e5-4eca-be1f-718c96055c79:liste,58a58b5a-8a63-441b-b314-996221f309dd:liste,65f44458-3dde-49de-9b19-c52b60b5d1e8:liste,dccc9944-ddb7-4019-a95d-ec27679f70ba:liste,e3df4b02-559e-4624-b985-3fd49cfd1725:liste
DISABLE_DB_MIGRATIONS=true
DISABLE_CRON_JOBS_REGISTRATION=true
PGUSER=twenty
PGDATABASE=${var.pg_base}
PGHOST=${var.pg_hote}
PGPORT=${var.pg_port}
{{ with nomadVar "nomad/jobs/crm" }}
AUTH_GOOGLE_CLIENT_ID={{ .AUTH_GOOGLE_CLIENT_ID }}
AUTH_GOOGLE_CLIENT_SECRET={{ .AUTH_GOOGLE_CLIENT_SECRET }}
AUTH_GOOGLE_APIS_CALLBACK_URL={{ .AUTH_GOOGLE_APIS_CALLBACK_URL }}
APP_SECRET={{ .APP_SECRET }}
STORAGE_S3_ENDPOINT={{ range $i, $s := nomadService "garage-s3" }}{{ if eq $i 0 }}http://{{ $s.Address }}:{{ $s.Port }}{{ end }}{{ end }}
STORAGE_S3_NAME={{ .STORAGE_S3_NAME }}
STORAGE_S3_REGION={{ .STORAGE_S3_REGION }}
STORAGE_S3_ACCESS_KEY_ID={{ .STORAGE_S3_ACCESS_KEY_ID }}
STORAGE_S3_SECRET_ACCESS_KEY={{ .STORAGE_S3_SECRET_ACCESS_KEY }}
PGPASSWORD={{ .PG_SAAS_PASSWORD }}
PG_DATABASE_URL=postgres://twenty:{{ .PG_SAAS_PASSWORD }}@${var.pg_hote}:${var.pg_port}/${var.pg_base}?sslmode=verify-full&sslrootcert=/secrets/pg-saas-ac.crt
REDIS_URL=redis://:{{ .REDIS_PASSWORD }}@${var.redis_hote}:${var.redis_port}
{{ end }}
{{ with nomadVar "veridian/ia-identite" }}
VERIDIAN_IA_IDENTITE_SECRET={{ .secret }}
AI_PROVIDERS='{"veridian":{"npm":"@ai-sdk/openai-compatible","name":"veridian","label":"Veridian","baseUrl":"https://app.veridian.site/api/ia/v1","apiKey":"{{ .cle_instance }}","models":[{"name":"veridian-auto","label":"Assistant Veridian","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"claude-opus","label":"Claude Opus","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"claude-sonnet","label":"Claude Sonnet","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"claude-haiku","label":"Claude Haiku","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"gpt","label":"GPT","contextWindowTokens":200000,"maxOutputTokens":8192},{"name":"mistral-large","label":"Mistral Large","contextWindowTokens":200000,"maxOutputTokens":8192}]}}'
{{ end }}
EOH
      }
      # 22/12/2026 (CASA Config 4, nomad-veridian fiche 58) : certificat de l'AC interne de pg-saas (aucun secret), lu dans
      # pki/pg-saas-ac-publique (politiques crm-server-lit-ac-pg-saas, crm-worker-lit-ac-pg-saas) : TLS verifie (verify-full).
      template {
        data        = <<EOH
{{ with nomadVar "pki/pg-saas-ac-publique" }}{{ .ca_crt }}{{ end }}
EOH
        destination = "secrets/pg-saas-ac.crt"
        perms       = "644"
        change_mode = "restart"
      }
      resources {
        cpu        = 600
        memory     = 912
        memory_max = 1600
      }
    }
  }

  # Redis du CRM : sorti de crm-db. Port et volume propres : le Redis de crm-db (16380, /opt/veridian-prod/crm-db/redis)
  # reste en place jusqu'à la purge de crm-db, il est le retour arrière. Le volume est une copie de son AOF, prise gel en main.
  group "redis" {
    count = 1

    constraint {
      attribute = "${meta.provider}"
      value     = var.noeud_provider
    }

    reschedule {
      attempts  = 0
      unlimited = false
    }

    restart {
      attempts = 10
      interval = "10m"
      delay    = "2s"
      mode     = "delay"
    }

    network {
      mode = "bridge"
      port "redis" {
        static       = var.redis_port
        to           = 6379
        host_network = "tailscale"
      }
    }

    task "crm-redis" {
      driver          = "docker"
      shutdown_delay  = "5s"
      config {
        security_opt = ["no-new-privileges:true"]
        labels = {
          "site.veridian.job"   = "${NOMAD_JOB_NAME}"
          "site.veridian.group" = "${NOMAD_GROUP_NAME}"
          "site.veridian.task"  = "${NOMAD_TASK_NAME}"
          "site.veridian.node"  = "${node.unique.name}"
          "site.veridian.tier"  = "saas-prod"
          "site.veridian.app"   = "crm"
        }
        image   = "ghcr.io/veridian-site/redis:7-20261126-cc2a313@sha256:f93473b0a94e5a62fe4988050e92984396381c69246b6c827a157d54788ab726"
        ports   = ["redis"]
        command = "redis-server"
        args    = ["--requirepass", "${REDIS_PASSWORD}", "--appendonly", "yes", "--maxmemory-policy", "noeviction", "--loglevel", "warning"]
        volumes = ["/opt/veridian-prod/crm/redis:/data"]
      }
      template {
        destination = "secrets/redis.env"
        perms       = "600"
        env         = true
        data        = <<EOH
{{ with nomadVar "nomad/jobs/crm" }}REDIS_PASSWORD={{ .REDIS_PASSWORD }}{{ end }}
EOH
      }
      service {
        name     = "crm-redis"
        provider = "nomad"
        port     = "redis"
        check {
          type     = "tcp"
          interval = "20s"
          timeout  = "5s"
        }
      }
      resources {
        cpu        = 100
        memory     = 192
        memory_max = 384
      }
    }
  }
}
