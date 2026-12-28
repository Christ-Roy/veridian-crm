# App Android « Téléphonie CRM » (remplace l'agent Termux)

> Installable par n'importe qui depuis le 13/11/2026 : parcours utilisateur dans [`../LISEZMOI.md`](../LISEZMOI.md),
> détails techniques dans « Installable par un tiers » plus bas.

Le Pixel envoie lui-même au CRM (workspace `veridian-4`) chaque appel, SMS, MMS et message vocal, dans les secondes
qui suivent l'événement : le record d'abord, l'audio ensuite, la transcription en dernier. Une vraie app Android
(paquet `site.veridian.telephonie`) au lieu de `ingestion/telephone.py` sous Termux, qu'Android 17 tuait (processus
fantômes, 12/11 à 00h55 ; `LOW_MEMORY` à 04h16), et dont `termux-call-log`/`termux-sms-list` se figeaient 120 s
(cinq cycles perdus le 12/11 entre 10h40 et 13h39). Aucun cron, aucun watchdog externe.

## Le contrat, à l'identique

`contrat/` est le port Kotlin de `ingestion/crm_telephonie.py` (et des fonctions de `telephone.py` qui en dépendent) :
`idSource`, rapprochement à la seconde (`cle_seconde`), compléter sans écraser, rattachement par E.164 sans jamais
créer de personne, titres, aperçus, `sourceTranscription` et `moteurTranscription`, découpe en tronçons, silences,
lignes horodatées. Il est vérifié **contre les sorties du Python** : `outils/fixtures_contrat.py` les génère
(`contrat/src/test/resources/fixtures.json`, données fictives) et `ContratTest` exige l'égalité.

```bash
python3 outils/fixtures_contrat.py --verifier   # code 1 si le Python a changé sans que les fixtures suivent
./gradlew -p contrat test                         # JDK seul, sans SDK Android (CI)
```

Vu échouer le 12/11 (mutation, puis restauration) : règle `+330` retirée, rapprochement à la seconde retiré,
« écraser » au lieu de « compléter », arrondi Java au lieu de Python, silence final de `silencedetect` retiré ;
et un vrai écart attrapé au premier passage (horodatage des silences : ffmpeg multiplie par la base de temps).

Écart voulu, sans effet sur les doublons : la date vient du fournisseur Android **à la milliseconde**, comme
l'ingestion de `mail` (`crm-telephonie ingerer`), alors que Termux la tronquait à la seconde. Un `idSource` créé
par Termux (`appel:1794485255000:…`) et celui de l'app (`appel:1794485255200:…`) désignent le même événement :
`cle_seconde` les rapproche, l'app complète et ne recrée rien.

## Architecture

| Pièce | Rôle |
|---|---|
| `ServiceSynchro` (premier plan, `specialUse`) | déclencheurs : `ContentObserver` sur le journal d'appels, `content://sms`, `content://mms` et `content://mms-sms` (un MMS envoyé par Google Messages ne notifie que lui, mesuré le 12/11), dernier `_id` des SMS et MMS relu toutes les 60 s dans le fournisseur local ; `FileObserver` sur `/sdcard/Recordings/JemRec` ; `TelephonyCallback` (fin d'appel) ; réseau revenu |
| `Recepteur` | `BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`, `SMS_RECEIVED`, MMS (`WAP_PUSH`), `PHONE_STATE`, chargeur branché |
| `EcouteNotifications` | une notification du téléphone (nouveau message vocal) : la messagerie est sondée tout de suite |
| `Sources` | lecture **directe et incrémentale** par le ContentResolver (lignes plus récentes que le curseur, 15 min de recouvrement), jamais tout l'historique à chaque événement |
| `Base` (SQLite) | la file persistante : un événement y entre avant tout appel réseau ; il en sort quand un plan contre le CRM ne donne plus rien à faire (empreinte gardée) |
| `Synchro` | un fil de lecture par type, un fil d'envoi des records (lots de 50), deux fils de fichiers (audio, pièces jointes) |
| `Vidange` (WorkManager, contrainte réseau) | vide la file au retour du réseau, et relance le service si le processus est mort |
| `ServiceTranscription` (processus `:transcription`) | Parakeet par JNI ; le modèle (≈ 880 Mo en mémoire) ne fait jamais tuer la synchronisation |
| `Adb` | le shell du téléphone pour l'app elle-même (messagerie vocale, voir plus bas) |

Survie : service `START_STICKY` (relancé par Android après un plantage ou un manque de mémoire), relancé au
démarrage, par WorkManager quand la file attend, et par toute commande. Aucun processus enfant : la limite des
processus fantômes d'Android 17, qui tuait Termux, ne s'applique pas.

**Hors ligne** : lecture et transcription continuent ; l'envoi échoue vite (2 essais par requête), la file attend,
WorkManager et le rappel réseau la vident au retour.

### Messagerie vocale

`com.android.voicemail.permission.READ_VOICEMAIL` est `signature|privileged|role` (mesuré sur ce Pixel le
12/11/2026, `pm list permissions -f`), `pm grant` la refuse : une app ordinaire ne peut pas lire le fournisseur.
Le shell (uid 2000) le peut. L'app parle donc le protocole adb à `adbd` du téléphone même, comme JemRec, avec **sa
propre clé RSA** (fichiers privés de l'app ; rien de Termux) :

- adb TCP sur `127.0.0.1:5555` : la clé est acceptée **une fois** à l'écran (« Toujours autoriser », empreinte
  vérifiée contre celle que l'app écrit dans son journal) ;
- après un redémarrage, 5555 est fermé : l'app rallume le débogage sans fil (`WRITE_SECURE_SETTINGS`, accordée par
  `pm grant`), trouve son port (mDNS `_adb-tls-connect._tcp`, sinon balayage local), s'y connecte en TLS avec la même
  clé, puis rouvre 5555 (`tcpip:5555`). Ce que faisait le câble USB sur `rbt`.
- mesuré le 12/11 : port fermé par `adb usb` à 16h58:37, rouvert par l'app à 16h59:17 ; après un redémarrage en
  Wi-Fi (noyau à 16h59:48), service prêt et 5555 rouvert par l'app à 17h00:29, joignable depuis `mail` à 17h00:39 ;
- un échec de connexion adb n'est jamais une exception qui remonte : le 12/11, un refus TLS non attrapé faisait planter
  l'app en boucle après le redémarrage, et Android repoussait sa relance de 3 h (corrigé, vu échouer puis réussir) ;
- **limite** : le débogage sans fil exige le Wi-Fi. Redémarré hors Wi-Fi (4G seule), le téléphone n'a pas de shell
  pour l'app : appels, SMS et MMS passent (ContentResolver), les messages vocaux attendent le Wi-Fi.

Chaque message devient un Appel de direction `MESSAGERIE` (`idSource` `messagerie:<ms>:<numéro>`), audio AMR
converti en Opus. La transcription de Google fait foi quand le téléphone l'a.

### Transcription

Parakeet TDT 0.6B v3 q8_0, whisper.cpp `d2c6f05a` (1.9.5, cible `parakeet`) compilé par le NDK r28c pour
arm64 (`armv8.2-a+dotprod+i8mm+fp16`, sans OpenMP). Tronçons de 30 s coupés au milieu d'un silence, sans
chevauchement (`bench-transcription.md` sur `mail`), un fichier et un moteur à la fois, le plus récent d'abord,
reprise au tronçon. Un appel neuf est transcrit dès qu'il arrive, sauf sous 10 % débranché (il part alors au
branchement) ; les reprises en masse (« en charge ») attendent le chargeur et 30 % (`contrat/Politique.kt`, testé).
Aucune minuterie : le processus dort jusqu'à une demande, un branchement ou un changement de batterie qui franchit
un seuil ; seule une attente de mémoire (1,5 Go vérifiés avant de charger le modèle) ou d'un autre `parakeet-cli`/
`whisper-cli` est retentée à 60 s. Les appels enregistrés restés sans transcription (option coupée, panne) depuis
72 h sont remis en file au démarrage du service, au branchement et à l'activation de l'option (`rattraper`).
Le 13/11/2026, l'option coupée sans trace avait laissé dix appels sans texte : toute bascule d'option est
journalisée avec sa source, la coupure se confirme, et l'écran ne recrée plus ses vues toutes les 3 s. Une transcription déjà
au CRM est reprise, pas refaite. `moteurTranscription` porte la recette, outil compris
(`libparakeet (whisper.cpp d2c6f05, jni)`). Whisper small, secours de l'agent Termux, n'est pas embarqué.

Mesuré le 12/11 sur ce Pixel (10,6 min d'appel) : Parakeet 129 s, soit 12 s par minute d'appel (Termux :
11 s), modèle chargé en 1,3 à 2,5 s. Il fallait SVE2 et OpenMP (sans eux : 25 s par minute) et une priorité nice 9
(à `THREAD_PRIORITY_BACKGROUND`, Android met les fils de ggml sur les petits cœurs : 34 s par minute). Le décodage
de l'Opus de JemRec par MediaCodec coûte encore environ 7 s par minute d'appel (rééchantillonnage : 0,4 s).

Audio : décodage et Opus mono 32 kbit/s par les codecs d'Android (pas de ffmpeg) ; envoi direct
`createFileUpload` → `PUT` en flux → `completeFileUpload`, jamais le multipart (plafonné à 5 Mo). Un fichier ne part
qu'une fois son record créé ; un échec est retenté sans limite, de 30 s à 30 min (le délai double, WorkManager sous
contrainte réseau). `audio_wifi_apres_echecs` (réglage, 0 par défaut) : après ce nombre d'échecs de suite sur réseau
facturé, le fichier attend le Wi-Fi ; 0 = n'importe quel réseau (Robert a un forfait illimité, 12/11/2026).

## Construire (bastion), installer, piloter

```bash
capture/construire.sh                    # rise, pas le bastion : démon de capture (JDK 21), rangé dans app/src/main/assets
outils/construire.sh                     # bastion : whisper.cpp épinglé, tests du contrat, APK signé
outils/installer.sh APK --mode miroir --acces --modele   # mail : adb 5038, permissions, accès CRM, modèle
```

Jamais sur `mail` (poste de Robert). La clé de signature est dans `~/credentials/android/` sur le bastion, créée au
premier passage. SDK : `cmdline-tools` 12.0 vérifié contre le SHA-1 publié par Google (`repository2-3.xml`), NDK et
plateformes installés par `sdkmanager`, qui vérifie leur empreinte ; Gradle 8.13 par son SHA-256
(`gradle-wrapper.properties`).

Commandes (shell seulement, permission `DUMP`) :

```bash
C="am broadcast -a site.veridian.telephonie.COMMANDE -n site.veridian.telephonie/.Commandes --es c"
pixel shell "$C etat"                              # mode, file, adb, curseurs
pixel shell "$C mode --es valeur ecriture"          # miroir → écriture (tout est replanifié une fois)
pixel shell "$C relire --ez complet true"
pixel shell "$C ce-qui-part --es appels sortants --es inconnus tout"   # sans valeur : dit ce qui vaut
pixel shell "$C suivre-crm"                          # réglage de l'espace et fiches modifiées, tout de suite
pixel shell "$C retranscrire --es depuis 2026-11-10 [--ez maintenant true]"
```

Lisible sans commande : `journal.log` est écrit en direct dans `/sdcard/Android/data/site.veridian.telephonie/files/`
(`adb pull`), avec `etat.json` réécrit par le service à chaque nouvelle ligne (file, enregistreur, transcription :
en cours, en attente et pourquoi, dernière faite). `etat` y ajoute `delais.tsv` (délai entre l'événement et sa
création au CRM) et le plan miroir. Sans adb, l'écran de l'app et la notification du service montrent l'état de
l'enregistreur et de la file de transcription. Journal sans donnée personnelle, aussi dans `logcat -s TelephonieCRM`.

### Enregistrement des appels (JemRec) surveillé

JemRec enregistre par un processus du shell (`com.jemcik.jemrec.shell.Main`), lancé par adb ; après un
redémarrage, adb n'existe qu'en Wi-Fi (débogage sans fil). Sans Wi-Fi, rien ne peut le relancer sans root :
`setprop persist.adb.tcp.port` est refusé au shell (`default_prop`, mesuré le 14/11/2026). L'app ne le masque pas :
`Enregistreur` vérifie le processus (shell de l'app, sinon connexion à sa boucle locale) au démarrage du service, au
retour du Wi-Fi, au début de chaque appel ; une notification persistante « Enregistrement des appels inactif »
reste tant qu'il ne tourne pas (pas pendant les 2 premières minutes après le démarrage, sauf appel), effacée dès
qu'il revient ; 150 s après chaque appel décroché, son fichier doit exister, sinon « Appel non enregistré ». En
Wi-Fi, l'app rallume le débogage sans fil pour JemRec. Elle ne rouvre plus 5555 si l'enregistreur tourne :
`tcpip:5555` redémarre adbd, et init tue avec lui l'enregistreur de JemRec.

## Mesuré en production (12/11/2026, après la bascule de 17h01)

| Événement réel | Délai fin de l'événement → record au CRM |
|---|---|
| appel sortant (17h01:20) | 6,6 s ; audio porté 6 s après le record ; transcription Parakeet sur le téléphone 41 s après |
| SMS reçus (17h04:28, 17h29:55) | 1,3 à 2,0 s |
| MMS reçu (17h27:58) | 2,9 s (3,5 s selon `createdAt`) |
| messagerie vocale | pas encore de message neuf ; les 8 existants planifiés à l'identique de Termux |

Rejeu : deux replanifications complètes (passage en écriture), 0 création, 0 doublon à la seconde au CRM.
Arrêt forcé : `am force-stop` → service au premier plan en moins d'1 s ; `am stop-app` → 10 s. Redémarrage en Wi-Fi :
service prêt et port 5555 rouvert par l'app 41 s après le démarrage du noyau.

## Mode miroir, puis bascule

En `miroir`, l'app lit et planifie contre le vrai CRM sans rien écrire (`miroir.jsonl`).
`outils/miroir_comparer.py` (bastion) compare ce plan à ce que l'agent Termux a écrit : chaque record créé depuis
une date doit être connu de l'app, chaque création qu'elle aurait faite doit exister avec les mêmes champs.
Bascule : `mode ecriture`, puis côté Termux `SVDIR=$PREFIX/var/service sv down crm-telephone` (ses fichiers restent
pour revenir en arrière : `sv up crm-telephone` et `mode miroir`).

## Chez un client, sans technicien (Robert, 24/11/2026)

Téléphonie s'active nativement dans le CRM (Paramètres > Applications). L'app sonde les objets à la connexion et à chaque
démarrage ; s'ils manquent, elle demande elle-même l'activation avec le jeton OAuth du membre : `triggerInstallApplication`
sur `/metadata`, puis le suivi du travail (`findInstallApplicationJobStatus`). Tout se décide dans `contrat/Installation.kt`.

| Réponse (mesurée le 24/11 sur le staging, toujours en HTTP 200) | État à l'écran | File |
|---|---|---|
| `jobId`, travail en attente, actif ou terminé | « Votre CRM se prépare », puis envoi tout seul | retenue jusqu'à ce que tout se lise |
| `FORBIDDEN` / `PERMISSION_DENIED` : membre sans la permission Applications | « Un administrateur doit activer Téléphonie dans Paramètres > Applications » ; sonde toutes les 5 min | retenue |
| travail `FAILED`, « is not allowed on workspace » : garde de l'instance (VER-173), connue **après** un `jobId` accepté | « pas encore proposé dans votre CRM » ; sonde toutes les 30 min | retenue |
| travail `FAILED` pour une autre raison | nouvel essai de 1 min à 1 h | retenue |
| `NOT_FOUND` (app inconnue), `GRAPHQL_VALIDATION_FAILED` (Twenty ancien), ou clé API | comme avant : « l'app Téléphonie n'est pas installée » | pas retenue |
| panne, réseau, réponse illisible | nouvel essai de 30 s à 10 min | retenue si les objets manquent |

- **Prêt** = chaque champ que l'app écrit, et `personId`, se lit sur les deux objets (`cheminSonde`). Mesuré le 24/11 sur le
  staging : Twenty rend l'objet lisible avant tous ses champs (migrations différées), la simple lecture mentait.
- Retenue : rien ne part, rien ne sort de la file, aucun essai n'est compté ; un 401 de cette demande ne demande jamais
  de reconnexion (la sonde, elle, oui si la connexion est vraiment morte).
- Perte corrigée (`Suite`) : les refus comptaient comme des vérifications. Un appel refusé trois fois (plugin absent) sortait
  de la file aussitôt créé, donc sans son enregistrement ni ses pièces jointes.
- Un téléphone connecté à un autre CRM que la veille oublie empreintes, personnes et fichiers de l'ancien, et repasse en mode
  essai. L'adresse se tape en un mot (« monentreprise ») pour un espace Veridian.

Reste hors de portée d'un client seul : l'enregistrement des appels (JemRec, débogage sans fil) donc leur transcription, la
messagerie vocale (adb), et la transcription Whisper du serveur (veridian-4 seul).

**Transcription de l'enregistreur natif (Pixel, 24/11/2026).** Possible : tout ce que l'app transcrit elle-même, à partir de l'audio
qu'elle a (Parakeet sur le téléphone, JemRec pour les appels). Pas possible : lire la transcription que l'enregistreur natif
de Google produit, faute d'API publique pour une app tierce ; l'app ne la lit donc pas et ne la remonte pas. Non vérifié sur
un téléphone, aucun test n'a été joué sur ce point.

## Ce qui part au CRM : quels appels, et de qui (Robert, 25/11 puis 28/12/2026)

« L'app téléphonie doit avoir des réglages genre appels sortant unique, appel entrant sortant, prospect uniquement présent dans le crm
ou alors tout, et moi c'est tout pour mon workspace. » Deux choix visibles ensemble dans les réglages (`contrat/Retenue.kt`) :

| Choix | Valeurs |
|---|---|
| Quels appels | entrants et sortants (défaut) ; sortants uniquement (un message vocal, un appel manqué ou rejeté est entrant ; les SMS n'en dépendent pas) |
| De qui | les personnes du CRM, avec (`fiche`, défaut) ou sans (`rien`) la ligne des appels inconnus (numéro, date, durée ; ni nom, ni audio, ni texte) ; tout le monde (`tout`) |

Rien n'est jeté : un retenu garde son numéro dans `synchro`. Quand il apparaît sur une personne (`oublierNumeros`) ou quand un choix
change, le téléphone est relu et ce qui manque part, sans doublon. Un numéro porté par deux personnes compte comme inconnu. Le
partage ligne à ligne de Twenty (`record-share`, `private-record`, `rls`) est sous licence Enterprise, interdit ici : le côté privé est
le téléphone. Limite : un SMS effacé du téléphone avant que la personne entre au CRM est perdu.

**Par espace.** Une fiche « Réglage Téléphonie » dans le CRM (plugin Téléphonie 0.4.1, objet `reglageTelephonie`, `contrat/ReglageEspace.kt`)
vaut pour tous les téléphones de l'espace : relue toutes les 10 min, gardée hors ligne, elle l'emporte champ par champ sur le téléphone,
qui prévient son propriétaire par une notification et grise le choix. Champ vide, fiche absente ou plugin ancien : le téléphone décide.
Une panne n'efface jamais le dernier réglage lu. Tout membre qui peut modifier les fiches peut modifier celle-ci.

**Conversations chiffrées (28/12/2026).** Android 17 marque `restricted=1` les messages des conversations chiffrées de Google Messages et les
cache aux applications (`READ_RESTRICTED_MESSAGES` refusée) : 33 SMS sur 147 et 148 MMS/RCS sur 1 026 sur le Pixel de Robert. Le shell
les voit : l'option « Conversations chiffrées » les lit par l'accès adb de l'app, comme la messagerie vocale (`contrat/Fournisseur.kt`,
`Sources.proteges`, curseur à part qui attend quand le shell manque). Coupée par défaut, expliquée avant d'être activée ; un réglage
d'espace ne suffit pas, l'accès adb se donne sur le téléphone. Les messages à code (`contains_otp`) ne sont jamais demandés.

**Une personne ajoutée au CRM** est prise en deux minutes environ, téléphone éveillé, et dès que l'écran s'allume (`Synchro.suivreCrm` : seules les fiches modifiées depuis
la dernière lecture, à l'heure du CRM). Avant le 28/12, il fallait un nouvel événement et un index de plus de 30 min.

## L'accueil : les appels et leur texte (Robert, 28/12/2026)

« Sur la page racine on veut les enregistrements directement […] avec les transcripts. » `AccueilActivity` : une ligne d'état (une carte
seulement s'il y a quelque chose à régler), la recherche (nom, numéro, mot de l'appel), la liste par jour avec les premiers mots, et
`LecteurAppel` en bas d'écran, texte affiché d'office. L'état détaillé est dans les réglages.

**Effacer un enregistrement (RGPD, 28/12/2026).** « Effacer » dans le lecteur : `Effacements` retire tout de suite le son, le texte et
les envois en attente du téléphone, puis vide `enregistrement` et `transcription` de la fiche (repris hors réseau, repassé 10 min pour un
envoi déjà parti). Seule la fiche qui porte ce fichier ou ce texte est touchée (`contrat/Effacement.kt`). La fiche garde date, durée et
personne. Limite : l'historique natif de Twenty (`timelineActivity`) garde l'ancien texte, même fiche détruite, et la clé du téléphone n'y a pas accès.

## Mise à jour à distance (Robert, 24/11/2026)

L'app lit un manifeste public (`manifeste.json` de la release du canal) au démarrage, au retour du réseau et après un appel,
au plus une fois par jour ; elle télécharge sur réseau non limité, jamais pendant un appel, un enregistrement ou une
transcription ; elle vérifie taille, SHA-256, paquet, certificat identique au sien et `versionCode` supérieur, puis installe
par PackageInstaller. Décisions : `contrat/MiseAJour.kt` ; réseau et installation : `MiseAJourApp.kt`.

| Canal | Release | Qui l'avance |
|---|---|---|
| essai | `telephonie-android-essai` | chaque push sur `staging` ; née en brouillon, invisible tant que Robert ne la publie pas |
| stable (défaut, les clients) | `telephonie-android` | une promotion à la main, d'une version déjà en essai : mêmes octets, même SHA-256 |

Actions (GitHub, workflow `telephonie-android`, « Run workflow » sur `staging`) :

| Action | Effet |
|---|---|
| `etat` | lecture seule des deux canaux |
| `promouvoir` (code, pourcentage) | essai → stable, 10 % par défaut ; le lien public ne suit qu'à 100 % |
| `pourcentage` | élargit ; la part d'un téléphone est stable (tirée au hasard chez lui, jamais envoyée) |
| `suspendre` (raison) / `reprendre` | coupe-circuit : plus aucune installation, même d'un fichier déjà téléchargé (manifeste relu moins de 10 min avant) |
| `minimale` (code) | en dessous, le pourcentage ne retient plus |
| `retour` (commit) | voir « Revenir à une version d'avant » |

**Geste de l'utilisateur.** Une fois : installer à la main la première version qui sait se mettre à jour, puis « Autoriser les
mises à jour automatiques » (Android : « Installer des applis inconnues »). Ensuite rien : Android 12 et plus laisse une app se
mettre à jour elle-même (`UPDATE_PACKAGES_WITHOUT_USER_ACTION`, `USER_ACTION_NOT_REQUIRED`). Sans cette autorisation, ou si le
fabricant ou Play Protect s'y oppose, une notification par jour avec un bouton « Installer ». Protection Avancée (Android 16)
interdit toute installation hors Play Store.

**Limite connue (24/11, émulateur Android 14).** Sans l'autorisation, la notification s'affiche, mais la toucher a ouvert l'app au
lieu de l'écran d'Android ; cause non trouvée. Le chemin sûr est le bouton « Autoriser les mises à jour automatiques » de l'app :
une fois l'autorisation donnée, la version en attente s'installe seule, le jour même. « Vérifier maintenant » repose la notification.

**Ce qui survit.** Android garde les données privées d'un paquet mis à jour (même nom, même certificat) : base SQLite, réglages,
clé du Keystore, autorisations. `MiseAJourTest` garde que le code ne renomme ni ne vide rien ; un changement de schéma ne fait
qu'**ajouter** (`onDowngrade` garde une base plus récente). Android relance le service par `MY_PACKAGE_REPLACED`.

**Poser l'essai sur un téléphone (Robert, 25/11/2026).** Écran d'accueil : version, code et canal suivi (« canal d'essai » ou « canal stable »).
Par adb, `canal` seul dit le canal, `canal --es valeur essai|stable` le change (autre valeur refusée). Le geste en un coup :

```bash
outils/pilote.sh --serial <adresse adb> --apk telephonie-crm-<code>.apk   # 0 prouvé, 1 écart, 2 non abouti
```

Il vérifie version plus ancienne et même certificat, sha256 contre `manifeste.json` du canal d'essai, sauvegarde `etat.json`, `install -r`,
canal essai, `REQUEST_INSTALL_PACKAGES allow`, puis compare mode, accès, schéma, clé, synchro et préparation du CRM après la mise à jour.
`outils/epreuve_mise_a_jour.py` rejoue la mise à jour d'une version à l'autre sur émulateur contre `outils/faux_crm.py` (jamais un vrai
téléphone ni un vrai CRM) : envois en panne gardés en file, aucun doublon, aucune perte, deux sabotages qui doivent échouer.
`noterCrm` : une version qui n'a jamais noté l'adresse du CRM (celle du 14/11) n'est pas « sur un autre CRM » (`Adresse.autreCrm`).

**Vie privée.** Une lecture publique, sans jeton, cookie ni paramètre ; agent fixe (celui d'Android nomme le modèle). GitHub voit
une adresse IP, comme pour toute page.

**`versionCode`** = minutes Unix. L'ancien `aaMMjjHH` était égal pour deux constructions d'une même heure et reculait au passage
à l'heure d'hiver.

### Revenir à une version d'avant

Android refuse un `versionCode` inférieur : on reconstruit l'ancien code avec un numéro supérieur.

1. `suspendre` (canal stable, raison) : plus aucun téléphone n'installe la version fautive.
2. `outils/retour.sh --verifier <commit>` (dit si ce commit peut servir), puis action `retour` avec ce commit : il est
   reconstruit et publié **en essai** (`…-retour`). Refusé hors de `staging`, et avant la mise à jour à distance (les
   téléphones n'en reviendraient plus).
3. Vérifier sur nos téléphones (canal d'essai), puis `reprendre`, `promouvoir` ce code à 100 %.

## Installable par un tiers (13/11/2026)

| Pièce | Rôle |
|---|---|
| `AccueilActivity` | l'écran : connexion, test, autorisations, envoi, options, état |
| `Acces` / `OAuth` | accès au CRM : clé API, ou OAuth natif de Twenty (enregistrement dynamique RFC 7591, PKCE S256, retour sur `127.0.0.1`), jetons chiffrés au Keystore, renouvelés seuls |
| `Modele` | Parakeet q8_0 téléchargé par le DownloadManager (Wi-Fi, reprise), SHA-256 vérifié |
| `Reglages.migrer` | schéma 2 : un téléphone déjà configuré reçoit en valeurs explicites ses anciens défauts |

Twenty sans patch : `/.well-known/oauth-authorization-server`, `/oauth/register` (client public, PKCE obligatoire),
`/authorize` (écran de consentement natif), `/oauth/token`. Le client enregistré dynamiquement agit avec le rôle
du membre connecté (`resolve-application-role-id.util.ts`), donc avec ses droits ; la clé API au rôle
Téléphone reste le parcours à accès limité. Une app Twenty ne peut pas créer de clé API (`createApiKey` exige une
session d'utilisateur : `api-key-role-write-access-policy.constant.ts`). Jeton d'accès 30 min, refresh 60 jours
renouvelé à chaque usage ; une révocation n'invalide pas le jeton d'accès en cours, elle prend effet à son
renouvellement (30 min au plus).

Test de connexion sans rien écrire : `PATCH /rest/<objet>/00000000-0000-4000-8000-000000000000` rend 404 si
l'écriture est permise, 403 sinon (mesuré le 13/11/2026 sur le staging, clé Téléphone contre clé Admin).

Refus du CRM (401 après un renouvellement, `invalid_grant`) : `reconnexion` posée dans les réglages, l'envoi
s'arrête sans rien perdre, notification persistante « Reconnecter à Twenty » ; la reconnexion relance tout, le
plan rapproche par `idSource` (aucun doublon).

`appareil` est un SELECT aux options fixes (`PIXEL_8_PRO`, `GALAXY_S10E`, `AUTRE`) : un tiers est enregistré
`AUTRE`, sans nouveau champ, pour ne pas réécrire les fiches existantes.

Distribution : `.github/workflows/telephonie-android.yaml` (runners Veridian) construit, signe (secrets
`TELEPHONIE_SIGNATURE_JKS_B64`, `TELEPHONIE_SIGNATURE_MDP`) et publie en **essai** ; voir « Mise à jour à distance ».

### Mesuré le 12/11/2026 (heure de Paris)

Émulateur Android 16 (API 36, x86_64, KVM sur `dev`), workspace neuf du staging `magical-mint-octopus`, app Twenty
installée depuis le registre du serveur (`twenty app publish --private` puis `app install`), APK de la CI :

| Étape | Résultat |
|---|---|
| installation, autorisations | par les dialogues de l'app, aucune configuration par adb |
| « Se connecter avec Twenty » | écran de consentement natif de Twenty, retour sur `127.0.0.1`, « Connexion prête » (lecture, objets, droit d'écrire) |
| envoi activé, tout l'historique | 1 appel et 2 SMS importés |
| SMS reçu (19h22:30) | au CRM 2,5 s après |
| appel entrant raccroché (19h22:45) | au CRM 1,3 s après |
| connexion révoquée (19h23:44) | le jeton d'accès en cours reste valide jusqu'à son expiration (30 min) |
| refresh refusé (19h51:06, `invalid_grant`) | notification persistante « Reconnecter à Twenty », 3 événements gardés en file |
| reconnexion par le navigateur (19h54:35) | file vidée, notification effacée, 0 doublon d'`idSource` |
| mise à jour depuis l'APK du Pixel configurée à l'ancienne | mode écriture, clé (même empreinte), appareil `PIXEL_8_PRO` conservés |

Pixel de Robert, mis à jour à 19h56:28 avec l'APK de la CI : réglages, clé (empreinte identique à celle du
bastion), mode écriture et appareil conservés, service prêt en 4 s. Avant (12/11) : SMS 1,3 à 1,4 s, appel 6,1 à
6,6 s, MMS 1,8 à 2,9 s ; CRM 2047 appels et 8947 SMS, 0 doublon.

## Enregistrement sans JemRec (06/12/2026) : état, prouvé et non prouvé

Le moteur de capture de JemRec (Apache-2.0) est vendoré dans `capture/` : démon `capture/shellserver/` (identifiants
Téléphonie : `/data/local/tmp/telephonie-*`, préfixe `telephonie_rec_`), client ADB `capture/libadb/`. Commit de départ
JemRec : `capture/JEMREC-COMMIT` (`52894509d18f`). Licence et NOTICE de JemRec : `capture/LICENSE`, `capture/NOTICE.md`.
Reprendre une correction de l'amont : cloner JemRec, comparer au commit de départ, reporter le diff dans `capture/`
en gardant les identifiants ci-dessus, puis mettre à jour `capture/PATCHES.md` et `JEMREC-COMMIT`.

**Mise en route (écrans de `MiseEnRouteActivity`)** : options pour développeurs, débogage sans fil (activé sur le Wi-Fi),
puis « Associer l'appareil avec un code ». Le code se tape dans le volet de notifications pendant que le dialogue des
réglages reste ouvert (`SaisieCodeNotification`, `AppairageService`, appairage sur 127.0.0.1). Secours : port saisi à la
main, même écran. Un Wi-Fi qui bloque le mDNS ne bloque donc pas l'appairage, à condition de saisir le port affiché.

**Coexistence avec JemRec** (`capture/Coexistence.kt`, tests unitaires) : si JemRec est installé et enregistre, notre
démon n'enregistre pas ; un appel déjà enregistré par nous reste le nôtre jusqu'à sa fin. Un seul enregistreur à la fois.

**Prouvé sur émulateur Android 16 (`rise`, job Nomad batch `lourd`)** : installation de l'APK ; appel simulé entrant
(RINGING, décroché, raccroché, journal d'appels) ; l'app installée s'ouvre ; le volet de notifications est publié à l'étape 3 ;
le dialogue « Associer l'appareil avec un code » est confirmé ouvert avant le volet (texte « pairing code » lu). Tests
unitaires : 53 verts avant le volet de notifications, non relancés depuis.

**Non prouvé sur émulateur** : l'appairage de bout en bout avec le code tapé dans le volet (le champ de réponse et son
action « Taper le code » n'apparaissent pas dans le volet déplié du scénario ; cause non trouvée), le démon lancé, un appel enregistré, un fichier Ogg décodé (ffprobe), la
transcription, l'arrivée au CRM. Le son réel n'est pas testable sur émulateur (pas de SIM, audio muet attendu).

**Connu, à traiter ailleurs** : « Stream closed » dans les journaux (`Adb.kt`, messagerie vocale, ancien client) ;
ce n'est pas le flux d'appairage décrit ici.

**Procédure de bascule pour un test réel (Pixel de Robert, parente ou Robert seul)** : installer la build essai
(`versionName` `20261206.1625-6b25ebd114`, `versionCode` 29942845, canal essai) sur un téléphone qui a déjà la prod
et JemRec ; vérifier qu'aucun appel n'est enregistré deux fois et que JemRec continue ; passer un appel vers la
messagerie vocale de l'opérateur ; vérifier le fichier (durée, son non muet, `ffprobe`), la transcription Parakeet et
l'arrivée au CRM. **Bascule forcée vers l'enregistreur intégré : non implémentée** ; la coexistence choisit JemRec tant
qu'il est actif. Ajouter le réglage caché avant le test réel demandé par la parente.
