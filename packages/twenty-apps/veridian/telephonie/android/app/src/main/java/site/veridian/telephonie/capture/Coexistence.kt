package site.veridian.telephonie.capture

/** Qui enregistre les appels sur ce téléphone. Jamais les deux : un appel donné n'est enregistré qu'une fois. */
enum class Qui { NOTRE, JEMREC }

/**
 * La décision de coexistence.
 *  - [qui] : l'enregistreur en charge ;
 *  - [lancerNotre] : lancer notre démon (mise en route) ;
 *  - [couperNotre] : notre démon doit passer en mode arrêté (E 0) pendant que JemRec enregistre. Il reste lancé et
 *    répond, il n'enregistre plus.
 */
data class Choix(val qui: Qui, val lancerNotre: Boolean, val couperNotre: Boolean)

/**
 * Règle pure, sans Android ni réseau : testée sur la JVM (CoexistenceTest).
 *
 * Priorité à celui qui enregistre déjà. JemRec, quand il enregistre, ne se laisse pas arrêter par nous (aucune
 * commande vers son démon), donc c'est notre démon qui s'efface. Un démon de JemRec qui répond compte comme « il
 * enregistre » : sans lecture de son mode, on suppose le pire, et on ne fait jamais deux enregistrements.
 *
 *  1. JemRec installé et enregistre (démon qui répond, ou processus vu) : JemRec, pas de lancement ; si notre démon
 *     répond, il passe en mode arrêté.
 *  2. Sinon, notre démon répond : nous, en mode automatique, sans relancer.
 *  3. Sinon, personne ne tient l'enregistrement : nous, on lance notre démon.
 *
 * [jemrecEnregistre] : le processus de JemRec est vu par le shell de l'app.
 * [jemrecDemonRepond] : le port de JemRec (28472) accepte une connexion.
 */
object Coexistence {
    fun decider(
        jemrecInstalle: Boolean,
        jemrecDemonRepond: Boolean,
        notreDemonRepond: Boolean,
        jemrecEnregistre: Boolean,
    ): Choix {
        val jemrec = jemrecInstalle && (jemrecDemonRepond || jemrecEnregistre)
        return when {
            jemrec -> Choix(Qui.JEMREC, lancerNotre = false, couperNotre = notreDemonRepond)
            notreDemonRepond -> Choix(Qui.NOTRE, lancerNotre = false, couperNotre = false)
            else -> Choix(Qui.NOTRE, lancerNotre = true, couperNotre = false)
        }
    }
}
