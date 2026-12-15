# Espace as code : `twenty-admin appliquer`

Un fichier (JSON, ou YAML si PyYAML est là) décrit ce que doit porter l'espace CRM d'un client. `twenty-admin appliquer <fichier>`
le rend vrai, et seulement ce qui manque : rejouer ne crée aucun doublon. `--a-blanc` lit l'espace et dit ce qui serait fait,
sans rien écrire. Le fichier d'un vrai client vit dans son dossier (`~/clients/<client>/crm/espace.json`), jamais dans ce dépôt
public. Exemple complet : `cli/exemples/espace.exemple.json`.

## Ce que le fichier décrit

| Clé | Contenu | Étape |
|---|---|---|
| `espace` | sous-domaine de l'espace, né au Hub (première ouverture ou `hub app-access`) | requis |
| `env` | `prod` ou `staging` (sinon `--env`, défaut staging) | |
| `responsable` | adresse d'un membre : sa session (emprunt du Hub en prod) crée la clé de l'espace, rangée au coffre | requis dès qu'il y a apps, objets, champs ou données |
| `membres` | `[{email}]` attendus dans l'espace | contrôle seul : un absent est `en_attente`, l'identité naît au Hub |
| `apps` | plugins de `veridian-crm-apps` : un nom, ou `{nom, auto}` | installation à la version publiée, mise à niveau automatique |
| `objets` | `{nom, pluriel, libelle, libelle_pluriel?, icone?, description?}` (camelCase) | objet personnalisé créé s'il manque |
| `champs` | `{objet, nom, libelle, type, options?}` ; `type` parmi TEXT, NUMBER, BOOLEAN, DATE, DATE_TIME, SELECT, MULTI_SELECT, CURRENCY, LINKS, EMAILS, PHONES, RATING, RICH_TEXT | champ créé s'il manque (jamais modifié), puis posé en colonne dans CHAQUE vue tableau de l'objet : Twenty ne le pose que dans la vue `INDEX`, et l'écran en affiche une autre (mesuré le 15/12/2026) |
| `donnees` | `{objet (pluriel REST), cle, lignes}` | lignes créées si aucune fiche ne porte déjà la même valeur de `cle` |

## Ce que rend chaque étape

`fait` (écrit maintenant), `deja` (rien à faire), `a_faire` (à blanc), `en_attente` (dépend du Hub ou d'une autre étape),
`echec` (code de sortie 1). Un fichier faux (clé inconnue, type inconnu, nom qui n'est pas en camelCase, responsable absent)
est refusé avant le premier appel.

## Ce qu'il ne fait pas, exprès

- Créer un compte, un membre ou un plan : le Hub seul (`hub`), CLAUDE.md de la plateforme, « Identité ».
- Modifier ou retirer un objet, un champ, une fiche : un fichier rejoué ne détruit rien. Un retrait se fait à la main, ou par
  `rest`/`metadata`, en connaissance de cause.
