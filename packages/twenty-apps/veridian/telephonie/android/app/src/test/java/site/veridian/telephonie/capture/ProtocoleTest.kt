package site.veridian.telephonie.capture

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Le protocole du démon, sans téléphone : preuves contre la fixture faite à la main, PONG, noms. */
class ProtocoleTest {

    /** handshake.txt : une poignée de main réelle, octets et MAC (capture/shellserver/tests/fixtures). */
    private fun fixture(): Map<String, String> = javaClass.getResourceAsStream("/handshake.txt")!!
        .bufferedReader().readLines()
        .filter { it.isNotBlank() && !it.startsWith("#") }
        .associate { ligne -> ligne.split('\t').let { it[0] to it[1] } }

    private fun octets(hex: String): ByteArray = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private fun hex(b: ByteArray): String = b.joinToString("") { "%02x".format(it) }

    @Test
    fun preuvesCalculeesCommeLeDemon() {
        val f = fixture()
        val jeton = f.getValue("token")
        val nonceClient = octets(f.getValue("client_nonce"))
        val nonceDemon = octets(f.getValue("daemon_nonce"))
        assertEquals(f.getValue("daemon_proof"), hex(Protocole.preuveDemon(jeton, nonceClient, nonceDemon)))
        assertEquals(f.getValue("client_proof"), hex(Protocole.preuveClient(jeton, nonceClient, nonceDemon)))
    }

    @Test
    fun laPreuveDuDemonEtCelleDuClientNeSeConfondentPas() {
        val f = fixture()
        val jeton = f.getValue("token")
        val nc = octets(f.getValue("client_nonce"))
        val nd = octets(f.getValue("daemon_nonce"))
        assertNotEquals(hex(Protocole.preuveDemon(jeton, nc, nd)), hex(Protocole.preuveClient(jeton, nc, nd)))
    }

    @Test
    fun unAutreJetonDonneUneAutrePreuve() {
        val f = fixture()
        val nc = octets(f.getValue("client_nonce"))
        val nd = octets(f.getValue("daemon_nonce"))
        assertNotEquals(f.getValue("daemon_proof"), hex(Protocole.preuveDemon("autre-jeton", nc, nd)))
    }

    @Test
    fun pongAvecVersionBuildEtCapacites() {
        val p = Protocole.analysePong("PONG 2 1a2b3c4d fetch-length list-end app-calls")!!
        assertEquals(2, p.version)
        assertEquals("1a2b3c4d", p.build)
        assertTrue(p.annonceLongueur)
        assertTrue("list-end" in p.capacites)
    }

    @Test
    fun pongSeulVautVersionUn() {
        val p = Protocole.analysePong("PONG")!!
        assertEquals(1, p.version)
        assertNull(p.build)
        assertFalse(p.annonceLongueur)
    }

    @Test
    fun uneAutreReponseNestPasUnPong() {
        assertNull(Protocole.analysePong("BYE"))
        assertNull(Protocole.analysePong(null))
    }

    @Test
    fun nomsDuDemonSeulementLesNotres() {
        assertTrue(Protocole.estNomDemon("telephonie_rec_1765012345678_in.dat"))
        assertTrue(Protocole.estNomDemon("telephonie_rec_1765012345678_in_voip-com.whatsapp.dat"))
        assertFalse(Protocole.estNomDemon("jemrec_rec_1765012345678_in.dat"))
        assertFalse(Protocole.estNomDemon("../telephonie_rec_1765012345678_in.dat"))
    }

    @Test
    fun nomEncodeEnDeuxOctetsBigEndian() {
        assertArrayEquals(byteArrayOf(0, 2, 'a'.code.toByte(), 'b'.code.toByte()), Protocole.nomEncode("ab"))
    }
}
