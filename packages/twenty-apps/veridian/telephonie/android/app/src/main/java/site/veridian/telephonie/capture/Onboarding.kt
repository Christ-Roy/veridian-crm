package site.veridian.telephonie.capture

/**
 * La mise en route pas à pas, en logique pure (testée sur le JVM) : ce qui manque encore, dans l'ordre affiché.
 * Chaque état est lu en direct sur le téléphone ; rien n'est considéré acquis parce qu'on l'a déjà vu.
 */
object Onboarding {
    enum class Etape { PERMISSIONS, FICHIERS, BATTERIE, MISES_A_JOUR, ENREGISTREUR, CRM }

    data class Etat(
        val permissions: Boolean,
        val fichiers: Boolean,
        val batterie: Boolean,
        val miseAJour: Boolean,
        val enregistreur: Boolean,
        val crm: Boolean,
    )

    /** Les étapes restantes, dans l'ordre d'affichage. */
    fun manquantes(e: Etat): List<Etape> = buildList {
        if (!e.permissions) add(Etape.PERMISSIONS)
        if (!e.fichiers) add(Etape.FICHIERS)
        if (!e.batterie) add(Etape.BATTERIE)
        if (!e.miseAJour) add(Etape.MISES_A_JOUR)
        if (!e.enregistreur) add(Etape.ENREGISTREUR)
        if (!e.crm) add(Etape.CRM)
    }

    /** Vrai seulement quand toutes les étapes sont vraies : « tout est prêt ». */
    fun complet(e: Etat): Boolean = manquantes(e).isEmpty()

    fun prochaine(e: Etat): Etape? = manquantes(e).firstOrNull()
}
