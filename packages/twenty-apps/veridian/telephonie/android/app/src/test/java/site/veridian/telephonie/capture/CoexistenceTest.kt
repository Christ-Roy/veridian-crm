package site.veridian.telephonie.capture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** Le tableau de décision : qui enregistre, quand notre démon se lance, quand il s'arrête. */
class CoexistenceTest {

    /** Pixel de Robert : JemRec installé et actif (démon qui répond, processus vu). */
    @Test
    fun jemrecInstalleEtActifSansNotreDemon() {
        assertEquals(Choix(Qui.JEMREC, lancerNotre = false, couperNotre = false),
            Coexistence.decider(jemrecInstalle = true, jemrecDemonRepond = true, notreDemonRepond = false, jemrecEnregistre = true))
    }

    @Test
    fun jemrecInstalleEtArreteLanceNotreDemon() {
        assertEquals(Choix(Qui.NOTRE, lancerNotre = true, couperNotre = false),
            Coexistence.decider(jemrecInstalle = true, jemrecDemonRepond = false, notreDemonRepond = false, jemrecEnregistre = false))
    }

    @Test
    fun jemrecAbsentLanceNotreDemon() {
        assertEquals(Choix(Qui.NOTRE, lancerNotre = true, couperNotre = false),
            Coexistence.decider(jemrecInstalle = false, jemrecDemonRepond = false, notreDemonRepond = false, jemrecEnregistre = false))
    }

    @Test
    fun lesDeuxDemonsRepondentJemrecEnregistreNotreSeCoupe() {
        assertEquals(Choix(Qui.JEMREC, lancerNotre = false, couperNotre = true),
            Coexistence.decider(jemrecInstalle = true, jemrecDemonRepond = true, notreDemonRepond = true, jemrecEnregistre = true))
    }

    @Test
    fun notreDemonDejaLanceSansJemrecNeSeRelancePas() {
        assertEquals(Choix(Qui.NOTRE, lancerNotre = false, couperNotre = false),
            Coexistence.decider(jemrecInstalle = false, jemrecDemonRepond = false, notreDemonRepond = true, jemrecEnregistre = false))
    }

    @Test
    fun jemrecInstalleMaisArreteNotreDemonReprend() {
        assertEquals(Choix(Qui.NOTRE, lancerNotre = false, couperNotre = false),
            Coexistence.decider(jemrecInstalle = true, jemrecDemonRepond = false, notreDemonRepond = true, jemrecEnregistre = false))
    }

    /** JemRec se lance pendant que notre démon tourne : son port répond avant que le shell le voie. */
    @Test
    fun jemrecQuiSeLanceCouperaNotreDemon() {
        assertEquals(Choix(Qui.JEMREC, lancerNotre = false, couperNotre = true),
            Coexistence.decider(jemrecInstalle = true, jemrecDemonRepond = true, notreDemonRepond = true, jemrecEnregistre = false))
    }

    @Test
    fun processusVuSansPortEstJemrec() {
        assertEquals(Choix(Qui.JEMREC, lancerNotre = false, couperNotre = false),
            Coexistence.decider(jemrecInstalle = true, jemrecDemonRepond = false, notreDemonRepond = false, jemrecEnregistre = true))
    }

    /** Sans dossier JemRec, JemRec n'est pas installé : aucune affirmation venue de lui ne compte. */
    @Test
    fun jemrecNonInstalleNeCompteJamais() {
        assertEquals(Choix(Qui.NOTRE, lancerNotre = true, couperNotre = false),
            Coexistence.decider(jemrecInstalle = false, jemrecDemonRepond = true, notreDemonRepond = false, jemrecEnregistre = true))
    }

    /** Sur les seize combinaisons : jamais deux enregistreurs, jamais un lancement sur un démon qui répond. */
    @Test
    fun seizeCombinaisonsRespectentLesDeuxRegles() {
        for (installe in listOf(false, true)) for (port in listOf(false, true))
            for (notre in listOf(false, true)) for (shell in listOf(false, true)) {
                val x = Coexistence.decider(installe, port, notre, shell)
                val jemrec = installe && (port || shell)
                if (jemrec) {
                    assertEquals(Qui.JEMREC, x.qui)
                    assertFalse(x.lancerNotre)
                    assertEquals(notre, x.couperNotre)
                } else {
                    assertEquals(Qui.NOTRE, x.qui)
                    assertEquals(!notre, x.lancerNotre)
                    assertFalse(x.couperNotre)
                }
                assertFalse("un lancement sur un démon qui répond", x.lancerNotre && notre)
                assertFalse("notre démon en marche pendant que JemRec enregistre", jemrec && notre && !x.couperNotre)
            }
    }

    /** Un appel que notre démon enregistre reste le nôtre : JemRec qui démarre en cours d'appel ne nous coupe pas. */
    @Test
    fun jemrecDemarrePendantUnAppelQueNousEnregistrons() {
        assertEquals(Choix(Qui.NOTRE, lancerNotre = false, couperNotre = false),
            Coexistence.decider(jemrecInstalle = true, jemrecDemonRepond = true, notreDemonRepond = true,
                jemrecEnregistre = true, appelNotreEnCours = true))
    }

    /** Notre démon qui ne répond plus pendant notre appel n'est pas relancé au milieu de l'appel. */
    @Test
    fun pendantUnAppelQueNousEnregistronsNiLancementNiCoupure() {
        assertEquals(Choix(Qui.NOTRE, lancerNotre = false, couperNotre = false),
            Coexistence.decider(jemrecInstalle = false, jemrecDemonRepond = false, notreDemonRepond = false,
                jemrecEnregistre = false, appelNotreEnCours = true))
    }

    /** JemRec déjà actif avant l'appel, notre démon qui répond : JemRec enregistre, nous passons en arrêt. */
    @Test
    fun jemrecDejaActifAvantLAppelNousCoupons() {
        assertEquals(Choix(Qui.JEMREC, lancerNotre = false, couperNotre = true),
            Coexistence.decider(jemrecInstalle = true, jemrecDemonRepond = true, notreDemonRepond = true,
                jemrecEnregistre = false, appelNotreEnCours = false))
    }

    /** Sur les seize combinaisons, pendant un appel que nous enregistrons : toujours nous, jamais de coupure. */
    @Test
    fun pendantUnAppelQueNousEnregistronsSeizeCombinaisons() {
        for (installe in listOf(false, true)) for (port in listOf(false, true))
            for (notre in listOf(false, true)) for (shell in listOf(false, true)) {
                val x = Coexistence.decider(installe, port, notre, shell, appelNotreEnCours = true)
                assertEquals(Choix(Qui.NOTRE, lancerNotre = false, couperNotre = false), x)
            }
    }
}
