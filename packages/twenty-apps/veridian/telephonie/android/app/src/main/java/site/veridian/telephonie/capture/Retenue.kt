package site.veridian.telephonie.capture

import kotlin.math.abs

/**
 * Quel enregistrement part au CRM : celui de notre démon, et seulement lui (JemRec est retiré). Un appel attend son
 * fichier : il n'est pas envoyé avant, sauf passé [DELAI_ATTENTE_MS] après la fin de l'appel, et ce cas est signalé.
 * Enregistrement jamais activé : aucun fichier ne viendra, l'appel part tout de suite.
 */
object Retenue {
    /** Un fichier de notre démon : son début (ms) et son nom. */
    data class Fichier(val debut: Long, val nom: String)

    /** Délai après la fin d'un appel avant de l'envoyer sans enregistrement, avec alerte. */
    const val DELAI_ATTENTE_MS = 120_000L

    enum class Attente { ATTEND, PRET, ALERTE }

    /** Ce qu'il reste à attendre : l'envoi est reprogrammé pour ce moment-là, sinon il partait au hasard d'un autre événement
     *  (vu le 29/12/2026 : jusqu'à 30 min). */
    fun resteMs(debutAppel: Long, dureeMs: Long, maintenant: Long, delaiMs: Long = DELAI_ATTENTE_MS): Long =
        (debutAppel + dureeMs + delaiMs - maintenant).coerceIn(1_000L, delaiMs)

    fun attendre(debutAppel: Long, dureeMs: Long, fichiers: List<Fichier>, maintenant: Long, active: Boolean,
                 tolerance: Long = 120_000L, delaiMs: Long = DELAI_ATTENTE_MS): Attente {
        val notreFichier = fichiers.any { abs(it.debut - debutAppel) <= tolerance }
        return when {
            notreFichier || !active -> Attente.PRET
            maintenant - (debutAppel + dureeMs) < delaiMs -> Attente.ATTEND
            else -> Attente.ALERTE
        }
    }
}
