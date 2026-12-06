package site.veridian.telephonie

/**
 * Ce que dit l'écran d'accueil, en logique pure (testée sur le JVM, sans Android) : un seul état, une seule action.
 * Vocabulaire d'artisan : ni « démon », ni « manifeste », ni « port », ni « file », ni « adb ».
 * L'écran lit les états réels (autorisations, CRM, enregistreur, batterie) et ne décide rien d'autre ici.
 */
object Accueil {
    enum class Ton { OK, A_REGLER }

    /** Ce que le bouton principal fait. Chaque valeur a un seul écran ou une seule demande système derrière. */
    enum class Action { AUTORISER, CONNECTER, REESSAYER, MISE_EN_ROUTE, BATTERIE }

    /** Signe d'une carte : coche verte, point orange, ou rien à dire encore. */
    enum class Signe { OK, ATTENTION, NEUTRE }

    /** Un envoi récent : heure locale (HH:mm) et ce qui a été envoyé, en mots d'usage. */
    data class Envoi(val heure: String, val quoi: String)

    /**
     * Les faits lus sur le téléphone. `autorisationsManquantes` est déjà en français lisible (« journal d'appels »).
     * `crmPreparation` : message quand le CRM n'a pas encore activé l'app (appels retenus), sinon null.
     */
    data class Entree(
        val autorisationsManquantes: List<String>,
        val crmConfigure: Boolean,
        val crmReconnexion: String?,
        val crmPreparation: String?,
        val crmNom: String?,
        val enregistreurActif: Boolean,
        val batterieLibre: Boolean,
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

    /** Tous les problèmes, dans l'ordre où ils se règlent : sans connexion au CRM, rien ne part, donc d'abord. */
    fun reglages(e: Entree): List<Reglage> = buildList {
        when {
            !e.crmConfigure -> add(Reglage("Connectez l'app à votre Twenty pour que les appels et SMS y arrivent.",
                "Se connecter à Twenty", Action.CONNECTER))
            e.crmReconnexion != null -> add(Reglage("Twenty demande une nouvelle connexion. Rien n'est perdu : " +
                "les appels attendent sur le téléphone.", "Se reconnecter à Twenty", Action.CONNECTER))
            e.crmPreparation != null -> add(Reglage(e.crmPreparation, "Réessayer", Action.REESSAYER))
        }
        if (e.autorisationsManquantes.isNotEmpty()) add(Reglage(
            "Autorisez l'accès à : ${e.autorisationsManquantes.joinToString(", ")}.", "Autoriser", Action.AUTORISER))
        if (!e.enregistreurActif) add(Reglage("L'enregistrement des appels n'est pas en route.",
            "Mettre en route", Action.MISE_EN_ROUTE))
        if (!e.batterieLibre) add(Reglage("Android peut arrêter l'app quand l'écran est éteint.",
            "Laisser l'app active", Action.BATTERIE))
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
            detail = premier?.phrase ?: "Les appels et SMS partent seuls vers votre CRM.",
            action = premier?.action,
            libelleAction = premier?.libelleBouton,
            aRegler = a.size,
            cartes = cartes(e),
        )
    }

    fun cartes(e: Entree): List<Carte> = listOf(
        Carte(
            "Derniers appels envoyés au CRM",
            if (e.derniersEnvois.isEmpty()) "Aucun envoi pour l'instant."
            else e.derniersEnvois.take(3).joinToString("\n") { "${it.heure}  ·  ${it.quoi}  ✓" },
            if (e.derniersEnvois.isEmpty()) Signe.NEUTRE else Signe.OK,
        ),
        Carte(
            "Enregistrement des appels",
            if (e.enregistreurActif) "Actif ✓" else "Pas en route",
            if (e.enregistreurActif) Signe.OK else Signe.ATTENTION,
        ),
        Carte(
            "Connexion au CRM",
            when {
                !e.crmConfigure -> "Pas encore connecté"
                e.crmReconnexion != null -> "Nouvelle connexion nécessaire"
                e.crmNom != null -> "Connecté à ${e.crmNom} ✓"
                else -> "Connecté ✓"
            },
            when {
                !e.crmConfigure || e.crmReconnexion != null -> Signe.ATTENTION
                else -> Signe.OK
            },
        ),
    )
}
