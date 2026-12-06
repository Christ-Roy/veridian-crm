package site.veridian.telephonie.capture

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SurveillanceTest {
    @Test
    fun demonVivantRienNEstRelance() {
        assertFalse(Decisions.doitRelancer(true))
    }

    @Test
    fun demonMortEstRelance() {
        assertTrue(Decisions.doitRelancer(false))
    }

    @Test
    fun okRefuseSiAucunNouveauProcessus() {
        assertFalse(Decisions.lancementConfirme(setOf(100), setOf(100)))
        assertFalse(Decisions.lancementConfirme(emptySet(), emptySet()))
    }

    @Test
    fun okAccordeQuandUnPidNeufTientLePort() {
        assertTrue(Decisions.lancementConfirme(setOf(100), setOf(100, 200)))
    }
}
