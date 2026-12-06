package site.veridian.telephonie

import org.junit.Assert.assertEquals
import org.junit.Test

class NonSuiviTest {
    @Test
    fun unNumeroEnFormesDifferentesEstLeMemeExclusion() {
        val exclus = setOf(NonSuivi.cle("06 12 34 56 78")!!)
        assertEquals(true, NonSuivi.exclu("+33 6 12 34 56 78", exclus))
        assertEquals(true, NonSuivi.exclu("0033612345678", exclus))
    }

    @Test
    fun unAutreNumeroPasse() {
        val exclus = setOf(NonSuivi.cle("06 12 34 56 78")!!)
        assertEquals(false, NonSuivi.exclu("+33 6 99 88 77 66", exclus))
    }

    @Test
    fun unNumeroNonIdentifiableNeCorrespondARien() {
        val exclus = setOf(NonSuivi.cle("06 12 34 56 78")!!)
        assertEquals(false, NonSuivi.exclu("CIC", exclus))
        assertEquals(false, NonSuivi.exclu(null, exclus))
    }
}
