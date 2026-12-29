package site.veridian.telephonie

import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BalayageTest {
    private fun dans(s: Long) = System.nanoTime() + TimeUnit.SECONDS.toNanos(s)

    @Test
    fun unTelephoneQuiRefuseVoitTousSesPortsEssayes() {
        assertEquals(listOf(1024, 40000, 65535), Adb.portsOuverts((1024..65535).asSequence(), dans(20)) { it in setOf(1024, 40000, 65535) })
    }

    /** S10e : 150 ms par port fermé, soit 20 min pour tout essayer. */
    @Test(timeout = 10_000)
    fun unTelephoneQuiFaitAttendreNeBloquePasLaSurveillance() {
        val debut = System.nanoTime()
        Adb.portsOuverts((1024..65535).asSequence(), dans(1)) { Thread.sleep(150); false }
        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - debut) < 3_000)
    }
}
