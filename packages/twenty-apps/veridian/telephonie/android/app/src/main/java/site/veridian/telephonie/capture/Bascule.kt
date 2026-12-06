package site.veridian.telephonie.capture

/**
 * La bascule vers l'enregistreur intégré, en logique pure (sans Android, testée sur le JVM).
 *
 * - [AUTO] : coexistence normale (JemRec enregistre s'il est actif, sinon notre démon).
 * - [INTEGRE] : JemRec est ignoré pour l'appel en cours ou le prochain ; notre démon enregistre seul.
 *
 * Retour automatique en [AUTO] : à la fin d'un appel ([apresAppel]), et au bout de [DUREE_MS] (24 h) si aucun appel
 * n'est passé. Pose : broadcast de débogage réservé au shell (BasculeRecepteur), ou interrupteur caché de l'écran État.
 */
object Bascule {
    const val AUTO = "auto"
    const val INTEGRE = "integre"
    const val DUREE_MS = 24L * 3_600_000L

    /** La valeur reçue, si c'en est une ; null sinon (rien n'est posé pour une valeur inconnue). */
    fun valider(valeur: String?): String? = valeur?.trim()?.lowercase()?.takeIf { it == AUTO || it == INTEGRE }

    /** Le mode en vigueur à [maintenant] : [INTEGRE] seulement pendant [DUREE_MS] après sa pose, sinon [AUTO]. */
    fun modeEnVigueur(mode: String, depuis: Long, maintenant: Long): String =
        if (mode == INTEGRE && maintenant >= depuis && maintenant - depuis < DUREE_MS) INTEGRE else AUTO

    /**
     * Le mode figé à l'instant d'un appel (sonnerie ou décroché) : si la bascule est « intégré » à cet instant, l'appel
     * est marqué. Le marquage survit au retour en automatique : la retenue le lit après coup, pas le mode courant.
     */
    fun marquerSiIntegre(liste: List<Long>, mode: String, instant: Long): List<Long> =
        if (mode == INTEGRE && liste.none { kotlin.math.abs(it - instant) < 1_000L }) (liste + instant).takeLast(20) else liste

    /** Après un appel, le mode repasse en automatique. */
    fun apresAppel(): String = AUTO

    /**
     * Peut-on décider d'un enregistreur ? Si le contrôle de JemRec est « non vérifiable » (null) en mode auto, JemRec
     * garde la main : notre démon n'est pas lancé. En mode intégré, le contrôle de JemRec n'est pas nécessaire.
     */
    fun controlePossible(integre: Boolean, parPort: Boolean?): Boolean = integre || parPort != null

    /** La décision de coexistence qui fait foi : en [INTEGRE], JemRec est ignoré, même s'il enregistre. */
    fun decider(
        integre: Boolean,
        installe: Boolean,
        jemrecRepond: Boolean,
        notreRepond: Boolean,
        jemrecEnregistre: Boolean,
        appelNotre: Boolean,
    ): Choix = Coexistence.decider(
        installe, jemrecRepond, notreRepond, jemrecEnregistre, appelNotreEnCours = appelNotre, ignorerJemrec = integre,
    )
}
