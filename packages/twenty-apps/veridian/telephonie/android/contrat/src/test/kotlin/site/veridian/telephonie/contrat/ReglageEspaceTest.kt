package site.veridian.telephonie.contrat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReglageEspaceTest {
    @Test fun toutPourLEspace() {
        val r = ReglageEspace.de(listOf(mapOf("appels" to "ENTRANTS_ET_SORTANTS", "personnes" to "TOUT_LE_MONDE", "conversationsChiffrees" to "OUI")))
        assertEquals(ReglageEspace(Retenue.Appels.TOUS, Retenue.Mode.TOUT, true), r)
        assertFalse(r.vide)
        assertTrue(r.libelle().contains("Tout le monde"))
    }

    @Test fun chaqueValeurDuCrmALaSienne() {
        assertEquals(Retenue.Mode.RIEN, ReglageEspace.de(listOf(mapOf("personnes" to "CRM"))).inconnus)
        assertEquals(Retenue.Mode.FICHE, ReglageEspace.de(listOf(mapOf("personnes" to "CRM_ET_LIGNE"))).inconnus)
        assertEquals(Retenue.Appels.SORTANTS, ReglageEspace.de(listOf(mapOf("appels" to "SORTANTS"))).appels)
        assertEquals(false, ReglageEspace.de(listOf(mapOf("conversationsChiffrees" to "NON"))).conversationsChiffrees)
    }

    @Test fun sansReglageLeTelephoneChoisit() {
        assertTrue(ReglageEspace.de(emptyList()).vide)
        assertTrue(ReglageEspace.de(listOf(mapOf("appels" to null, "personnes" to null))).vide)
        assertTrue("valeur d'une version future", ReglageEspace.de(listOf(mapOf("personnes" to "AUTRE_CHOSE"))).vide)
    }

    @Test fun unePanneNEffacePasLeReglage() {
        assertTrue(ReglageEspace.absent(400, "object 'reglagesTelephonie' not found"))
        assertTrue(ReglageEspace.absent(403, "{\"error\":\"ForbiddenException\"}"))
        assertFalse(ReglageEspace.absent(403, "<html>Attention Required"))
        for (code in listOf(null, 401, 404, 429, 500, 502, 503)) assertFalse("$code", ReglageEspace.absent(code, "reglagesTelephonie"))
        assertFalse(ReglageEspace.absent(400, "autre erreur"))
    }
}
