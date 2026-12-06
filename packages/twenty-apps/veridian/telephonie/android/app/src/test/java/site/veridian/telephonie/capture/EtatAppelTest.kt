package site.veridian.telephonie.capture

import org.junit.Assert.assertEquals
import org.junit.Test
import site.veridian.telephonie.capture.EtatAppel.DECROCHE
import site.veridian.telephonie.capture.EtatAppel.Evenement
import site.veridian.telephonie.capture.EtatAppel.REPOS
import site.veridian.telephonie.capture.EtatAppel.SONNE

class EtatAppelTest {
    @Test
    fun sortantSansSonnerieDemarreUnAppel() {
        // Un appel sortant passe de repos à décroché sans jamais sonner : c'est le cas qui n'avait aucun début.
        assertEquals(Evenement.DEBUT, EtatAppel.evenement(REPOS, DECROCHE))
    }

    @Test
    fun entrantQuiSonnePuisDecrocheDemarreUnSeulAppel() {
        assertEquals(Evenement.AUCUN, EtatAppel.evenement(REPOS, SONNE))
        assertEquals(Evenement.DEBUT, EtatAppel.evenement(SONNE, DECROCHE))
    }

    @Test
    fun decrocheDejaVuNeDemarrePasDeuxFois() {
        assertEquals(Evenement.AUCUN, EtatAppel.evenement(DECROCHE, DECROCHE))
    }

    @Test
    fun raccrocheEstLaFin() {
        assertEquals(Evenement.FIN, EtatAppel.evenement(DECROCHE, REPOS))
        assertEquals(Evenement.FIN, EtatAppel.evenement(SONNE, REPOS))
    }

    @Test
    fun sortantEnModeIntegreLanceLeDemonMemeSiJemrecEnregistre() {
        // Machine d'état + décision : OFFHOOK sans RINGING, bascule « intégré », JemRec actif → notre démon se lance.
        assertEquals(Evenement.DEBUT, EtatAppel.evenement(REPOS, DECROCHE))
        val choix = Bascule.decider(integre = true, installe = true, jemrecRepond = false, notreRepond = false,
            jemrecEnregistre = true, appelNotre = false)
        assertEquals(Qui.NOTRE, choix.qui)
        assertEquals(true, choix.lancerNotre)
    }
}
