package site.veridian.telephonie.contrat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Phrases inventées : aucun texte d'appel réel ici. */
class DouteuxTest {
    private val francais = listOf("[  0.0-  4.0] Oui bonjour, je vous rappelle pour le devis", "[  4.0-  8.0] on est d'accord sur la date et le prix")
    private val anglais = listOf("[  0.0-  4.0] Yeah so you know what I think that this is", "[  4.0-  8.0] the right one and we can go with that")

    @Test
    fun unTronconPasseALAnglaisEstRefait() {
        assertTrue(Decoupe.douteux(anglais, 8.0))
        assertFalse(Decoupe.douteux(francais, 8.0))
    }

    @Test
    fun uneSeulePhraseAnglaiseDansUnTronconFrancaisSuffit() {
        assertTrue(Decoupe.douteux(francais + francais + anglais.take(1), 12.0))
    }

    @Test
    fun unTronconPresqueVideEstRefaitSaufSilence() {
        assertTrue(Decoupe.douteux(listOf("[  0.0-  1.0] Oui"), 20.0))
        assertFalse(Decoupe.douteux(emptyList(), 2.0))
    }

    @Test
    fun quelquesMotsAnglaisDansUnePhraseFrancaiseNeSuffisentPas() {
        assertFalse(Decoupe.estAnglais("On fait un go live, c'est le right to use du client, et je vous envoie ça"))
    }

    @Test
    fun laRepriseRemplaceSeulementSiElleFaitMieux() {
        assertTrue(Decoupe.meilleure(francais + anglais, francais + francais))
        assertFalse(Decoupe.meilleure(anglais, emptyList()))
        assertTrue(Decoupe.meilleure(listOf("Oui"), francais))
        assertFalse(Decoupe.meilleure(francais, listOf("Oui")))
        assertFalse(Decoupe.meilleure(francais, francais + anglais))
    }

    @Test
    fun unAppelTenuEnAnglaisGardeSonTexte() {
        assertFalse(Decoupe.meilleure(anglais, anglais.reversed()))
    }

    @Test
    fun lAnglaisQuiResisteEstSignaleASaPlace() {
        val rendu = Decoupe.signalerFauxAnglais(francais + francais + anglais.take(1))
        assertEquals(francais + francais, rendu.dropLast(1))
        assertEquals("[  0.0-  4.0] ${Decoupe.MAL_COMPRIS}", rendu.last())
    }

    @Test
    fun unVraiAppelEnAnglaisNEstPasMasque() {
        assertEquals(anglais + francais.take(1), Decoupe.signalerFauxAnglais(anglais + francais.take(1)))
    }

    @Test
    fun lesSecondesParleesRetirentLesSilences() {
        assertEquals(21.0, Decoupe.parlees(30.0, listOf(0.0 to 4.0, 25.0 to 31.0)), 0.001)
    }
}
