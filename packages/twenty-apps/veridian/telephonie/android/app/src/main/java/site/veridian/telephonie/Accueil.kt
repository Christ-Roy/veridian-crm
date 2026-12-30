package site.veridian.telephonie

/**
 * Ce que dit l'écran d'accueil, en logique pure (testée sur le JVM, sans Android). Tout vient de [EtatGlobal] : chaque
 * problème y arrive avec sa réparation, et l'écran n'invente rien. Vocabulaire d'artisan : ni « démon », ni
 * « manifeste », ni « port », ni « file », ni « adb ».
 */
object Accueil {
    enum class Ton { OK, A_REGLER }

    /** Ce que le bouton principal fait. Chaque valeur a un seul écran ou une seule demande système derrière. */
    enum class Action { AUTORISER, CONNECTER, REESSAYER, MISE_EN_ROUTE, BATTERIE, WIFI, DEBOGAGE, ENVOI }

    /** Signe d'une carte : coche verte, point orange, ou rien à dire encore. */
    enum class Signe { OK, ATTENTION, NEUTRE }

    /** Un envoi récent : heure locale (HH:mm) et ce qui a été envoyé, en mots d'usage. */
    data class Envoi(val heure: String, val quoi: String)

    /**
     * [etat] : l'état unique de l'app (EtatGlobal). [autorisationsManquantes] : libellés lisibles (« journal d'appels »),
     * lus ici puisque EtatGlobal dit seulement « des autorisations manquent ». [crmNom] : « veridian-4 ».
     */
    data class Entree(
        val etat: EtatGlobal,
        val autorisationsManquantes: List<String>,
        val crmNom: String?,
        val derniersEnvois: List<Envoi>,
    )

    /** Un problème à régler, avec le texte à montrer et le bouton qui le règle. */
    data class Reglage(val phrase: String, val libelleBouton: String, val action: Action)

    data class Carte(val titre: String, val texte: String, val signe: Signe)

    data class Verdict(
        val ton: Ton,
        val titre: String,
        val detail: String,
        /** Le bouton principal, s'il y a quelque chose à régler. */
        val action: Action?,
        val libelleAction: String?,
        val aRegler: Int,
        val cartes: List<Carte>,
    )

    /** Les problèmes d'EtatGlobal, dans son ordre (le CRM d'abord), traduits en bouton. */
    fun reglages(e: Entree): List<Reglage> = e.etat.problemes.map { p ->
        val crm = e.etat.crm
        when (p.reparation) {
            Reparation.AUTORISATIONS -> Reglage(
                if (e.autorisationsManquantes.isEmpty()) p.titre
                else "${p.titre}. À autoriser : ${e.autorisationsManquantes.joinToString(", ")}.",
                p.reparation.libelle, Action.AUTORISER)
            Reparation.DEMON -> Reglage(p.titre, "Relancer l'enregistrement", Action.MISE_EN_ROUTE)
            Reparation.BATTERIE -> Reglage(p.titre, "Laisser l'app active", Action.BATTERIE)
            Reparation.WIFI -> Reglage(p.titre, p.reparation.libelle, Action.WIFI)
            Reparation.DEBOGAGE -> Reglage(p.titre, p.reparation.libelle, Action.DEBOGAGE)
            Reparation.ENVOI -> Reglage(p.titre, p.reparation.libelle, Action.ENVOI)
            Reparation.CRM -> when (crm) {
                EtatCrm.INJOIGNABLE -> Reglage(p.titre, "Réessayer", Action.REESSAYER)
                EtatCrm.NON_CONFIGURE -> Reglage(p.titre, "Se connecter à Twenty", Action.CONNECTER)
                else -> Reglage(p.titre, "Se reconnecter à Twenty", Action.CONNECTER)
            }
        }
    }

    fun decrire(e: Entree): Verdict {
        val a = reglages(e)
        val premier = a.firstOrNull()
        return Verdict(
            ton = if (a.isEmpty()) Ton.OK else Ton.A_REGLER,
            titre = when (a.size) {
                0 -> "Tout fonctionne"
                1 -> "1 chose à régler"
                else -> "${a.size} choses à régler"
            },
            detail = premier?.phrase ?: "Les appels ${Edition.selon("et SMS ", "")}partent seuls vers votre CRM.",
            action = premier?.action,
            libelleAction = premier?.libelleBouton,
            aRegler = a.size,
            cartes = cartes(e),
        )
    }

    /** La ligne d'état quand tout va : l'accueil est aux enregistrements, le détail est dans les réglages. */
    fun ligneEtat(e: Entree): String = "Tout fonctionne ✓  ·  ${e.crmNom ?: "CRM connecté"}" +
        (e.derniersEnvois.firstOrNull()?.let { "  ·  dernier envoi ${it.heure}" } ?: "")

    fun cartes(e: Entree): List<Carte> = listOf(
        Carte(
            "Derniers appels envoyés au CRM",
            if (e.derniersEnvois.isEmpty()) "Aucun envoi pour l'instant."
            else e.derniersEnvois.take(3).joinToString("\n") { "${it.heure}  ·  ${it.quoi}  ✓" },
            if (e.derniersEnvois.isEmpty()) Signe.NEUTRE else Signe.OK,
        ),
        when (e.etat.demon) {
            EtatDemon.VIVANT -> Carte("Enregistrement des appels", "Actif ✓", Signe.OK)
            EtatDemon.MORT -> Carte("Enregistrement des appels", "Arrêté", Signe.ATTENTION)
            EtatDemon.INCONNU -> Carte("Enregistrement des appels", "Pas encore vérifié", Signe.ATTENTION)
            EtatDemon.ATTEND_WIFI -> Carte("Enregistrement des appels", EtatGlobalCalcul.LIBELLE_ATTEND_WIFI, Signe.ATTENTION)
            EtatDemon.WIFI_A_AUTORISER -> Carte("Enregistrement des appels", EtatGlobalCalcul.LIBELLE_WIFI_A_AUTORISER, Signe.ATTENTION)
            EtatDemon.NON_ACTIVE -> Carte("Enregistrement des appels", EtatGlobalCalcul.LIBELLE_NON_ACTIVE, Signe.NEUTRE)
        },
        when (e.etat.crm) {
            EtatCrm.CONNECTE -> Carte("Connexion au CRM", "Connecté à ${e.crmNom ?: "votre CRM"} ✓", Signe.OK)
            EtatCrm.NON_CONFIGURE -> Carte("Connexion au CRM", "Pas encore connecté", Signe.ATTENTION)
            EtatCrm.RECONNEXION -> Carte("Connexion au CRM", "Nouvelle connexion nécessaire", Signe.ATTENTION)
            EtatCrm.INJOIGNABLE -> Carte("Connexion au CRM", "Votre CRM ne répond pas", Signe.ATTENTION)
        },
    )
}
