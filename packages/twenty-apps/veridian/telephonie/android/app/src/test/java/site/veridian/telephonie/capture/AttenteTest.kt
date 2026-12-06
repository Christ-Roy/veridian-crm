package site.veridian.telephonie.capture

import org.junit.Assert.assertEquals
import org.junit.Test

class AttenteTest {
    private val debut = 1_000_000L
    private val duree = 30_000L
    private val notre = Retenue.Fichier(debut + 500, "notre.ogg")

    @Test
    fun unAppelAttendNotreFichierPendantLeDelaiApresSaFin() {
        assertEquals(Retenue.Attente.ATTEND, Retenue.attendre(debut, duree, emptyList(), debut + duree + 5_000))
    }

    @Test
    fun notreFichierLibereLAppel() {
        assertEquals(Retenue.Attente.PRET, Retenue.attendre(debut, duree, listOf(notre), debut + duree + 5_000))
    }

    @Test
    fun unLongAppelNAttendPasSonFichierDepuisSonDebut() {
        assertEquals(Retenue.Attente.ATTEND, Retenue.attendre(debut, 3 * 60_000L, emptyList(), debut + 3 * 60_000L + 5_000))
    }

    @Test
    fun auDelaiApresLaFinSansFichierOnAlerte() {
        assertEquals(Retenue.Attente.ALERTE, Retenue.attendre(debut, duree, emptyList(), debut + duree + Retenue.DELAI_ATTENTE_MS))
    }
}
