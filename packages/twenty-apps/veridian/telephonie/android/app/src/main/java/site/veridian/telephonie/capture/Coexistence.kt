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
 * Celui qui a commencé l'appel le garde jusqu'à sa fin ; l'autre n'enregistre pas cet appel. Donc :
 *  - un appel que notre démon enregistre ([appelNotreEnCours]) reste le nôtre : JemRec qui apparaît en cours d'appel
 *    ne nous arrête pas et ne nous fait pas relancer ; on ne touche pas à notre démon ;
 *  - hors de cet appel, JemRec présent (port, ou processus vu) l'emporte : notre démon passe en mode arrêté, sans
 *    relance ; JemRec absent : nous, en lançant notre démon si personne ne répond.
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
        appelNotreEnCours: Boolean = false,
        ignorerJemrec: Boolean = false,
    ): Choix {
        if (appelNotreEnCours) return Choix(Qui.NOTRE, lancerNotre = false, couperNotre = false)
        // Bascule « enregistreur intégré » (Bascule) : JemRec est ignoré, nous enregistrons seuls.
        val jemrec = !ignorerJemrec && jemrecInstalle && (jemrecDemonRepond || jemrecEnregistre)
        return when {
            jemrec -> Choix(Qui.JEMREC, lancerNotre = false, couperNotre = notreDemonRepond)
            notreDemonRepond -> Choix(Qui.NOTRE, lancerNotre = false, couperNotre = false)
            else -> Choix(Qui.NOTRE, lancerNotre = true, couperNotre = false)
        }
    }
}
