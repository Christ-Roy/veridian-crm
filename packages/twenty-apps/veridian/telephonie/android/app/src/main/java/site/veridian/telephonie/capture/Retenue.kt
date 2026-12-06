package site.veridian.telephonie.capture

/**
 * Quel enregistrement d'un appel part au CRM, en logique pure (testée sur le JVM). Un appel n'arrive jamais deux fois :
 *  - appel en mode « intégré » : seul notre fichier part ; le fichier de JemRec est ignoré (JemRec reste de son côté) ;
 *  - appel en mode « auto » : JemRec garde la main ; notre fichier éventuel est ignoré ;
 *  - un seul côté seul : il part.
 * Un appel est rattaché par l'heure de son début (à [tolerance] ms près).
 */
object Retenue {
    const val JEMREC = "jemrec"
    const val INTEGRE = "integre"

    /** Un fichier candidat : son début (ms), sa source ([JEMREC] ou [INTEGRE]) et son nom. */
    data class Fichier(val debut: Long, val source: String, val nom: String)

    /** La décision pour un fichier : gardé ou ignoré, avec la raison. */
    data class Decision(val fichier: Fichier, val garde: Boolean, val raison: String)

    fun retenir(fichiers: List<Fichier>, appelsIntegre: List<Long>, tolerance: Long = 120_000L): List<Decision> =
        fichiers.map { f ->
            val integreAppel = appelsIntegre.any { kotlin.math.abs(it - f.debut) <= tolerance }
            val frere = fichiers.any { it !== f && it.source != f.source && kotlin.math.abs(it.debut - f.debut) <= tolerance }
            when {
                // Un appel en intégré sans notre fichier : repli sur celui de JemRec, journalisé comme tel.
                !frere && integreAppel && f.source == JEMREC -> Decision(f, true, "repli JemRec : notre démon absent")
                !frere -> Decision(f, true, "seul : ${f.source}")
                integreAppel && f.source == INTEGRE -> Decision(f, true, "retenu : integre")
                integreAppel && f.source == JEMREC -> Decision(f, false, "ignoré : fichier JemRec d'un appel en intégré")
                !integreAppel && f.source == JEMREC -> Decision(f, true, "retenu : jemrec")
                else -> Decision(f, false, "ignoré : notre fichier, JemRec garde l'appel")
            }
        }

    /** Délai maximal d'attente de notre fichier pour un appel en intégré, après son début. */
    const val DELAI_ATTENTE_MS = 120_000L

    /**
     * Un appel en intégré n'envoie rien tant que notre fichier n'est pas là. Passé [delaiMs] après son début sans fichier,
     * il part sans enregistrement, et ce cas est signalé ([Attente.ALERTE]), jamais silencieux.
     */
    enum class Attente { ATTEND, PRET, ALERTE }

    fun attendre(debutAppel: Long, fichiers: List<Fichier>, maintenant: Long,
                 tolerance: Long = 120_000L, delaiMs: Long = DELAI_ATTENTE_MS): Attente {
        val notreFichier = fichiers.any { it.source == INTEGRE && kotlin.math.abs(it.debut - debutAppel) <= tolerance }
        return when {
            notreFichier -> Attente.PRET
            maintenant - debutAppel < delaiMs -> Attente.ATTEND
            else -> Attente.ALERTE
        }
    }
}
