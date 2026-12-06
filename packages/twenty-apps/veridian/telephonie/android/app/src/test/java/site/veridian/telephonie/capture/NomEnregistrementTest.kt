package site.veridian.telephonie.capture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import site.veridian.telephonie.contrat.Contrat
import org.junit.Test

/** Un nom du démon devient un nom que le contrat lit au même instant (heure de Paris). */
class NomEnregistrementTest {
    // 1765012345678 ms = 2025-12-06 10:12:25,678 à Paris (vérifié hors app, zoneinfo Europe/Paris).
    private val ms = 1_765_012_345_678L

    @Test
    fun unAppelEntrantSeLitAuMemeInstant() {
        val radical = Recuperation.radical("telephonie_rec_${ms}_in.dat")
        assertEquals("20251206_101225_in", radical)
        val lu = Contrat.lireNomJemrec(radical!!)!!
        assertEquals(ms - ms % 1000, lu.first)
        assertEquals("ENTRANT", lu.second)
    }

    @Test
    fun unAppelSortantSeLitAuMemeInstant() {
        val radical = Recuperation.radical("telephonie_rec_${ms}_out.dat")
        assertEquals("20251206_101225_out", radical)
        val lu = Contrat.lireNomJemrec(radical!!)!!
        assertEquals(ms - ms % 1000, lu.first)
        assertEquals("SORTANT", lu.second)
    }

    @Test
    fun uneEtiquetteDeplusNestPasAttribueAUnAppel() {
        // Appel rejoint en cours de route, ou passé par une messagerie : son sens est un indice, pas une preuve.
        val radical = Recuperation.radical("telephonie_rec_${ms}_joined_in.dat")
        assertEquals("20251206_101225_joined_in", radical)
        assertNull(Contrat.lireNomJemrec(radical!!))
    }

    @Test
    fun unNomVoipNestPasAttribue() {
        val radical = Recuperation.radical("telephonie_rec_${ms}_in_voip-com.whatsapp.dat")!!
        assertNull(Contrat.lireNomJemrec(radical))
    }

    @Test
    fun unNomQuiNestPasLeNotreEstRefuse() {
        assertNull(Recuperation.radical("jemrec_rec_${ms}_in.dat"))
        assertNull(Recuperation.radical("telephonie_rec_${ms}_in.ogg"))
    }
}
