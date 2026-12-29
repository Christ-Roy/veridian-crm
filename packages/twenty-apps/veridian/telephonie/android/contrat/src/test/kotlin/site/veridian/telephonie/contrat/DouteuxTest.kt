package site.veridian.telephonie.contrat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Phrases inventées : aucun texte d'appel réel ici. */
class DouteuxTest {
    private val francais = "[  0.0-  4.0] Oui bonjour, je vous rappelle pour le devis, on est d'accord sur la date et le prix"
    private val anglais = "[  0.0-  4.0] Yeah so you know what I think that this is the right one and we can go"

    @Test
    fun unTronconPasseALAnglaisEstRefait() {
        assertTrue(Decoupe.douteux(anglais, 4.0))
        assertFalse(Decoupe.douteux(francais, 4.0))
    }

    @Test
    fun unTronconPresqueVideEstRefaitSaufSilence() {
        assertTrue(Decoupe.douteux("[  0.0-  1.0] Oui", 20.0))
        assertFalse(Decoupe.douteux("", 2.0))
    }

    @Test
    fun quelquesMotsAnglaisDansUnePhraseFrancaiseNeSuffisentPas() {
        assertFalse(Decoupe.estAnglais("On fait un go live, c'est le right to use du client, et je vous envoie ça"))
    }

    @Test
    fun laRepriseRemplaceSeulementSiElleFaitMieux() {
        assertTrue(Decoupe.meilleure(anglais, francais))
        assertFalse(Decoupe.meilleure(anglais, "Yeah and you know that is the one"))
        assertFalse(Decoupe.meilleure(anglais, ""))
        assertTrue(Decoupe.meilleure("Oui", francais))
        assertFalse(Decoupe.meilleure(francais, "Oui"))
    }

    @Test
    fun lesSecondesParleesRetirentLesSilences() {
        assertEquals(21.0, Decoupe.parlees(30.0, listOf(0.0 to 4.0, 25.0 to 31.0)), 0.001)
    }
}
