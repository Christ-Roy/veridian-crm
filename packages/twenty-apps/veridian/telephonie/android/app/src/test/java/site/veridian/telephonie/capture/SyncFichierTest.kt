package site.veridian.telephonie.capture

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SyncFichierTest {
    private val octets = "jeton\n".toByteArray(Charsets.UTF_8)
    private val envoi = SyncFichier.envoi("/data/local/tmp/telephonie-jeton", octets)

    @Test
    fun lEnvoiDeclareUnFichierRegulierEnMode0600() {
        val spec = "/data/local/tmp/telephonie-jeton,${SyncFichier.MODE_PRIVE}".toByteArray(Charsets.UTF_8)
        assertEquals(0x0180 or 0x8000, SyncFichier.MODE_PRIVE)
        assertEquals("SEND", String(envoi, 0, 4, Charsets.US_ASCII))
        assertEquals(spec.size, le32(envoi, 4))
        assertArrayEquals(spec, envoi.copyOfRange(8, 8 + spec.size))
    }

    @Test
    fun lesDonneesSuiventEnDATAPuisDONE() {
        val debutData = 8 + "/data/local/tmp/telephonie-jeton,${SyncFichier.MODE_PRIVE}".length
        assertEquals("DATA", String(envoi, debutData, 4, Charsets.US_ASCII))
        assertEquals(octets.size, le32(envoi, debutData + 4))
        assertArrayEquals(octets, envoi.copyOfRange(debutData + 8, debutData + 8 + octets.size))
        val fin = envoi.size - 8
        assertEquals("DONE", String(envoi, fin, 4, Charsets.US_ASCII))
    }

    @Test
    fun okayEstUneReussiteFailUnRefus() {
        assertTrue(SyncFichier.reussi("OKAY\u0000\u0000\u0000\u0000".toByteArray(Charsets.US_ASCII)))
        assertFalse(SyncFichier.reussi("FAIL\u0005\u0000\u0000\u0000denie".toByteArray(Charsets.US_ASCII)))
        assertFalse(SyncFichier.reussi(ByteArray(0)))
    }

    private fun le32(o: ByteArray, at: Int): Int =
        (o[at].toInt() and 0xff) or ((o[at + 1].toInt() and 0xff) shl 8) or
            ((o[at + 2].toInt() and 0xff) shl 16) or ((o[at + 3].toInt() and 0xff) shl 24)
}
