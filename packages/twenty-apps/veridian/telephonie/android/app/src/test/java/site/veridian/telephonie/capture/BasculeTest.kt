package site.veridian.telephonie.capture

import org.junit.Assert.assertEquals
import org.junit.Test

class BasculeTest {
    private val pose = 1_000_000L
    private val h24 = Bascule.DUREE_MS

    @Test
    fun integreTientDans_les_24_heures() {
        assertEquals(Bascule.INTEGRE, Bascule.modeEnVigueur(Bascule.INTEGRE, pose, pose + h24 - 1))
    }

    @Test
    fun integreRevientEnAutomatiqueApres24Heures() {
        assertEquals(Bascule.AUTO, Bascule.modeEnVigueur(Bascule.INTEGRE, pose, pose + h24))
    }

    @Test
    fun uneDatePosteeDansLeFuturePasseEnAutomatique() {
        assertEquals(Bascule.AUTO, Bascule.modeEnVigueur(Bascule.INTEGRE, pose + 10, pose))
    }

    @Test
    fun appelTermineRepasseEnAutomatique() {
        assertEquals(Bascule.AUTO, Bascule.apresAppel())
    }

    @Test
    fun seulesLesDeuxValeursSontAcceptees() {
        assertEquals(Bascule.INTEGRE, Bascule.valider(" Integre "))
        assertEquals(Bascule.AUTO, Bascule.valider("auto"))
        assertEquals(null, Bascule.valider("miroir"))
        assertEquals(null, Bascule.valider(null))
    }

    @Test
    fun jemrecIgnoreQuandLaBasculeEstIntegre() {
        val choix = Coexistence.decider(
            jemrecInstalle = true, jemrecDemonRepond = true, notreDemonRepond = false,
            jemrecEnregistre = true, ignorerJemrec = true,
        )
        assertEquals(Qui.NOTRE, choix.qui)
        assertEquals(true, choix.lancerNotre)
    }

    @Test
    fun coexistenceNormaleQuandLaBasculeEstAuto() {
        val choix = Coexistence.decider(
            jemrecInstalle = true, jemrecDemonRepond = true, notreDemonRepond = false,
            jemrecEnregistre = true, ignorerJemrec = false,
        )
        assertEquals(Qui.JEMREC, choix.qui)
    }
}
