# Téléphone virtuel : installer et mettre à jour comme un client

Un Android 15 neuf avec le Play Store et Google Play Protect d'origine, dans un Job k3s. Il sert à voir ce que voit un client,
et à faire analyser chaque version par Google **avant** de la promouvoir : une version déjà analysée s'est installée sans fenêtre
d'analyse (vu le 29/12/2026, sur le même téléphone virtuel).

| Commande | Fait |
|---|---|
| `lancer.sh` | crée le téléphone et le passe en français (2 h au plus) |
| `parcours-page.sh <adresse de la page> <préfixe>` | installe l'édition client depuis la page, la relie, active l'envoi, reçoit un appel |
| `epreuve-maj.sh <code stable> <sha10 visé>` | met à jour l'édition complète depuis l'app, compare les réglages, reçoit un appel |
| `s '<commande>'`, `cap <nom>`, `ui.py ['texte']`, `emu <commande>` | shell, capture, texte à l'écran ou toucher, console |

Codes : 0 vrai, 1 faux, 2 non abouti. Captures et relevés : `~/.local/share/veridian-telephonie` (ou `TEL_ETAT`).

Avant : un espace jetable (`twenty-admin --env prod jetable:creer`), son nom dans `jetable.nom`, son compte dans
`jetable.compte` (première colonne : l'adresse), et une personne au numéro +33639980001 dans cet espace.

Après : `kubectl -n lots delete job telephone-virtuel`, puis `twenty-admin --env prod jetable:retirer <nom>`.

| Enregistrement | |
|---|---|
| `enregistreur.sh <préfixe>` | app reliée : les quatre étapes de l'enregistreur, puis un appel (son au CRM) |
| `transcrire.sh`, `modele.sh` | active la transcription, suit le téléchargement du modèle |
| `relancer-voix.sh` | redémarre avec une voix dans le micro ; pendant un appel, l'émulateur fournit quand même un bip |

Désinstaller l'app pendant que l'enregistreur tourne coupe le débogage : le téléphone virtuel reste « offline », il faut en recréer un.
Avant : `pkill -9 -f "[s]hell.Main 28473"`.

Jamais : désactiver Play Protect, ni installer l'édition client par `adb` pour conclure sur le parcours d'un client. L'édition de
départ de `epreuve-maj.sh` est posée par `adb`, la mise à jour vient de l'app.
