package site.veridian.telephonie.contrat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PersonnesTest {
    private fun p(id: String, vararg numeros: String, maj: String = "2026-12-28T19:14:00.000Z") = mapOf<String, Any?>("id" to id, "updatedAt" to maj,
        "phones" to mapOf("primaryPhoneNumber" to (numeros.firstOrNull() ?: ""), "primaryPhoneCallingCode" to "+33",
            "additionalPhones" to numeros.drop(1).map { mapOf("number" to it, "callingCode" to "+33") }))
    private val index = mapOf("+33611111111" to "a", "+33622222222" to "b")

    @Test fun unePersonneAjouteeApparaitToutDeSuite() {
        val s = Personnes.appliquer(index, emptySet(), listOf(p("c", "633333333")))
        assertEquals(setOf("+33633333333"), s.apparus)
        assertEquals("c", s.index["+33633333333"])
        assertEquals(3, s.index.size)
        assertFalse(s.relireTout)
    }

    @Test fun uneFicheRetoucheeSansNouveauNumeroNeRelitRien() {
        val s = Personnes.appliquer(index, emptySet(), listOf(p("a", "611111111")))
        assertTrue(s.apparus.isEmpty())
        assertEquals(index, s.index)
    }

    @Test fun unNumeroChangeLAncienPart() {
        val s = Personnes.appliquer(index, emptySet(), listOf(p("a", "644444444")))
        assertEquals(setOf("+33644444444"), s.apparus)
        assertFalse(s.index.containsKey("+33611111111"))
    }

    /** Jamais rattacher au hasard : un numéro partagé, ou déjà ambigu, se tranche sur la liste entière. */
    @Test fun unNumeroPartageFaitToutRelire() {
        assertTrue(Personnes.appliquer(index, emptySet(), listOf(p("c", "611111111"))).relireTout)
        assertTrue(Personnes.appliquer(index, emptySet(), listOf(p("c", "633333333"), p("d", "633333333"))).relireTout)
        val s = Personnes.appliquer(index, setOf("+33655555555"), listOf(p("c", "655555555")))
        assertTrue(s.relireTout)
        assertEquals(index, s.index)
    }

    @Test fun lHeureEstCelleDuCrm() {
        val l = listOf(p("a", maj = "2026-12-28T19:14:00.250Z"), p("b", maj = "2026-12-28T18:00:00.000Z"))
        assertEquals("2026-12-28T19:14:00.250Z", Personnes.dernier(l))
        assertEquals("2026-12-28T20:00:00.000Z", Personnes.dernier(l, "2026-12-28T20:00:00.000Z"))
        assertEquals(null, Personnes.dernier(emptyList()))
        assertEquals("updatedAt[gte]:\"2026-12-28T19:13:59.250Z\"", Personnes.filtreDepuis("2026-12-28T19:14:00.250Z"))
    }
}
