package site.veridian.telephonie.capture

/**
 * La machine d'état des appels, en logique pure (testée sur le JVM). Les valeurs sont celles de TelephonyManager
 * (CALL_STATE_IDLE, RINGING, OFFHOOK) : un appel sortant passe de repos à décroché sans jamais sonner, un entrant
 * sonne puis décroche. Le début d'appel est le passage à décroché, quel que soit le chemin.
 */
object EtatAppel {
    const val REPOS = 0
    const val SONNE = 1
    const val DECROCHE = 2

    enum class Evenement { DEBUT, FIN, AUCUN }

    fun evenement(dernier: Int, etat: Int): Evenement = when {
        etat == DECROCHE && dernier != DECROCHE -> Evenement.DEBUT
        etat == REPOS && dernier != REPOS -> Evenement.FIN
        else -> Evenement.AUCUN
    }
}
