package site.veridian.telephonie.capture

import org.junit.Assert.assertEquals
import org.junit.Test

class AttenteTest {
    private val debut = 1_000_000L
    private val notre = Retenue.Fichier(debut + 500, Retenue.INTEGRE, "notre.ogg")
    private val jemrec = Retenue.Fichier(debut, Retenue.JEMREC, "jemrec.ogg")

    @Test
    fun unAppelIntegreAttendNotreFichierMemeSiJemRecEstLa() {
        assertEquals(Retenue.Attente.ATTEND, Retenue.attendre(debut, listOf(jemrec), debut + 5_000))
    }

    @Test
    fun notreFichierLibereLAppel() {
        assertEquals(Retenue.Attente.PRET, Retenue.attendre(debut, listOf(jemrec, notre), debut + 5_000))
    }

    @Test
    fun auDelaiSansFichierOnAlerte() {
        assertEquals(Retenue.Attente.ALERTE, Retenue.attendre(debut, emptyList(), debut + Retenue.DELAI_ATTENTE_MS))
    }
}
