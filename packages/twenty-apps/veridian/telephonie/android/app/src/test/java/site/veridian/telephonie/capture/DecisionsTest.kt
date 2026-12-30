package site.veridian.telephonie.capture

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Validation des saisies de la mise en route : adresse, port et code d'appairage. */
class DecisionsTest {

    @Test
    fun ipv4ValidesAcceptees() {
        assertTrue(Decisions.ipv4Valide("192.168.1.20"))
        assertTrue(Decisions.ipv4Valide("0.0.0.0"))
        assertTrue(Decisions.ipv4Valide("255.255.255.255"))
        assertTrue(Decisions.ipv4Valide(" 10.0.0.7 "))
    }

    @Test
    fun ipv4InvalidesRefusees() {
        assertFalse(Decisions.ipv4Valide("192.168.1"))
        assertFalse(Decisions.ipv4Valide("192.168.1.256"))
        assertFalse(Decisions.ipv4Valide("192.168.1.020"))
        assertFalse(Decisions.ipv4Valide("192.168.1.2.3"))
        assertFalse(Decisions.ipv4Valide("192.168.1.-2"))
        assertFalse(Decisions.ipv4Valide("192.168.1.a"))
        assertFalse(Decisions.ipv4Valide(""))
        assertFalse(Decisions.ipv4Valide("fe80::1"))
    }

    @Test
    fun portsDeUnAs65535Acceptes() {
        assertTrue(Decisions.portValide("1"))
        assertTrue(Decisions.portValide("37099"))
        assertTrue(Decisions.portValide("65535"))
    }

    @Test
    fun portsHorsBornesRefuses() {
        assertFalse(Decisions.portValide("0"))
        assertFalse(Decisions.portValide("65536"))
        assertFalse(Decisions.portValide("99999"))
        assertFalse(Decisions.portValide("012"))
        assertFalse(Decisions.portValide("37a"))
        assertFalse(Decisions.portValide(""))
    }

    @Test
    fun codeASixChiffres() {
        assertTrue(Decisions.codeValide("123456"))
        assertTrue(Decisions.codeValide(" 000000 "))
        assertFalse(Decisions.codeValide("12345"))
        assertFalse(Decisions.codeValide("1234567"))
        assertFalse(Decisions.codeValide("12345a"))
        assertFalse(Decisions.codeValide(""))
    }

    /** S10e, 29/12/2026 : « Autoriser le débogage sans fil sur ce réseau ? » surgissait toutes les 30 à 90 s. */
    @Test
    fun laQuestionDAndroidNeSeReposePasAChaqueEssai() {
        val refus = 1_000_000_000_000L
        assertTrue(Decisions.peutReposerLaQuestion(0L, refus))
        assertFalse(Decisions.peutReposerLaQuestion(refus, refus + 90_000))
        assertTrue(Decisions.peutReposerLaQuestion(refus, refus + Decisions.SILENCE_MS))
        assertTrue("horloge reculée", Decisions.peutReposerLaQuestion(refus, refus - 1))
    }
}
