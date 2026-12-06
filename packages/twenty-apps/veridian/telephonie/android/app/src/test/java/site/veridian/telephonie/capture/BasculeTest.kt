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
    fun laDecisionDuDemonIgnoreJemrecSiLaBasculeEstIntegre() {
        // Garde-fou du défaut Pixel (2026-12-06) : le mode lu doit atteindre la décision au début d'appel.
        val integre = Bascule.decider(integre = true, installe = true, jemrecRepond = true, notreRepond = false,
            jemrecEnregistre = true, appelNotre = false)
        assertEquals(Qui.NOTRE, integre.qui)
        assertEquals(true, integre.lancerNotre)
        val auto = Bascule.decider(integre = false, installe = true, jemrecRepond = true, notreRepond = false,
            jemrecEnregistre = true, appelNotre = false)
        assertEquals(Qui.JEMREC, auto.qui)
    }

    @Test
    fun coexistenceNormaleQuandLaBasculeEstAuto() {
        val choix = Coexistence.decider(
            jemrecInstalle = true, jemrecDemonRepond = true, notreDemonRepond = false,
            jemrecEnregistre = true, ignorerJemrec = false,
        )
        assertEquals(Qui.JEMREC, choix.qui)
    }

    @Test
    fun marquageFigeLeModeAuSonneOuDecrocheEtSurvitAuRetourAuto() {
        // Ordre réel du Pixel : bascule « intégré », appel (sonnerie ou décroché), retour en automatique à la fin,
        // puis arrivée du fichier. Le marquage doit tenir : la retenue garde alors notre fichier.
        val marque = Bascule.marquerSiIntegre(emptyList(), Bascule.INTEGRE, pose + 5_000)
        assertEquals(listOf(pose + 5_000), marque)
        val auRetour = Bascule.apresAppel()
        assertEquals(Bascule.AUTO, auRetour)
        assertEquals(listOf(pose + 5_000), marque)
        val fichiers = listOf(
            Retenue.Fichier(pose, Retenue.JEMREC, "jemrec.ogg"),
            Retenue.Fichier(pose + 3_000, Retenue.INTEGRE, "integre.ogg"),
        )
        val gardes = Retenue.retenir(fichiers, marque).filter { it.garde }.map { it.fichier.source }
        assertEquals(listOf(Retenue.INTEGRE), gardes)
    }

    @Test
    fun enModeAutoRienNEstMarque() {
        assertEquals(emptyList<Long>(), Bascule.marquerSiIntegre(emptyList(), Bascule.AUTO, pose))
    }
}
