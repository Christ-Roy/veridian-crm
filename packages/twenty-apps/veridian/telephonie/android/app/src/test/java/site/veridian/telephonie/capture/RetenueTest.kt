package site.veridian.telephonie.capture

import org.junit.Assert.assertEquals
import org.junit.Test

class RetenueTest {
    private val debut = 1_800_000_000_000L

    private fun gardes(fichiers: List<Retenue.Fichier>, integre: List<Long>): List<String> =
        Retenue.retenir(fichiers, integre).filter { it.garde }.map { it.fichier.source }

    @Test
    fun modeIntegreUnFichierJemrecEtUnNotreDonneUnSeulEnvoiLeNotre() {
        val f = listOf(
            Retenue.Fichier(debut, Retenue.JEMREC, "jemrec.ogg"),
            Retenue.Fichier(debut + 2_000, Retenue.INTEGRE, "integre.ogg"),
        )
        assertEquals(listOf(Retenue.INTEGRE), gardes(f, listOf(debut)))
    }

    @Test
    fun modeAutoUnFichierJemrecEtUnNotreDonneUnSeulEnvoiCeluiDeJemrec() {
        val f = listOf(
            Retenue.Fichier(debut, Retenue.JEMREC, "jemrec.ogg"),
            Retenue.Fichier(debut + 2_000, Retenue.INTEGRE, "integre.ogg"),
        )
        assertEquals(listOf(Retenue.JEMREC), gardes(f, emptyList()))
    }

    @Test
    fun appelEnIntegreSansNotreFichierReplieSurJemrecEtLeDit() {
        val f = listOf(Retenue.Fichier(debut, Retenue.JEMREC, "jemrec.ogg"))
        val d = Retenue.retenir(f, listOf(debut)).single()
        assertEquals(true, d.garde)
        assertEquals("repli JemRec : notre démon absent", d.raison)
    }

    @Test
    fun unSeulFichierPart() {
        assertEquals(listOf(Retenue.JEMREC), gardes(listOf(Retenue.Fichier(debut, Retenue.JEMREC, "a.ogg")), emptyList()))
        assertEquals(listOf(Retenue.INTEGRE), gardes(listOf(Retenue.Fichier(debut, Retenue.INTEGRE, "b.ogg")), listOf(debut)))
    }

    @Test
    fun deuxAppelsDistinctsSontRetenusChacun() {
        val f = listOf(
            Retenue.Fichier(debut, Retenue.JEMREC, "a.ogg"),
            Retenue.Fichier(debut + 3_600_000, Retenue.JEMREC, "b.ogg"),
        )
        assertEquals(2, gardes(f, emptyList()).size)
    }

    @Test
    fun nonVerifiableEnAutoNeLanceRienEtGardeJemrec() {
        // Contrôle JemRec « non vérifiable » en mode auto : notre démon n'est pas lancé, JemRec garde la main.
        assertEquals(false, Bascule.controlePossible(integre = false, parPort = null))
        assertEquals(true, Bascule.controlePossible(integre = true, parPort = null))
    }
}
