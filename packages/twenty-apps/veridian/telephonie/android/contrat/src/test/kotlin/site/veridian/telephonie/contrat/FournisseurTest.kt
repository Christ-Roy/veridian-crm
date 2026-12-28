package site.veridian.telephonie.contrat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Les sorties sont celles du Pixel (Android 17, 28/12/2026), contenus remplacés. */
class FournisseurTest {
    private val erreur = "Error while accessing provider:sms\nandroid.database.sqlite.SQLiteException: no such column: restricted (code 1 SQLITE_ERROR)\n"

    @Test fun lesSmsSurPlusieursLignes() {
        val l = Fournisseur.lignes("Row: 0 date=1798397370727, address=+33600000001, type=2, body=Bonjour, vous allez bien ?\n\nRobert\n" +
            "Row: 1 date=1798397370999, address=+33600000002, type=1, body=NULL\n", Fournisseur.CLES_SMS)
        assertEquals(2, l.size)
        assertEquals("Bonjour, vous allez bien ?\n\nRobert", l[0]["body"])
        assertEquals("+33600000001", l[0]["address"])
        assertEquals(null, l[1]["body"])
    }

    @Test fun uneErreurNEstJamaisAucunMessage() {
        assertEquals(0, Fournisseur.lignes("No result found.\n", Fournisseur.CLES_SMS).size)
        assertThrows(Fournisseur.Illisible::class.java) { Fournisseur.lignes("", Fournisseur.CLES_SMS) }
        assertThrows(Fournisseur.Illisible::class.java) { Fournisseur.lignes(erreur, Fournisseur.CLES_SMS) }
        assertTrue(Fournisseur.sansRestriction(erreur))
        assertFalse(Fournisseur.sansRestriction("No result found.\n"))
    }

    @Test fun lesAdressesDeChaqueMessage() {
        val sortie = "MMS 1033\nRow: 0 type=137, address=+33620000001\nRow: 1 type=151, address=+33690000001\nMMS 1032\nNo result found.\nFIN\n"
        val a = Fournisseur.adresses(sortie)
        assertEquals(listOf("137" to "+33620000001", "151" to "+33690000001"), a[1033L])
        assertEquals(emptyList<Pair<String?, String?>>(), a[1032L])
        assertThrows(Fournisseur.Illisible::class.java) { Fournisseur.adresses(sortie.removeSuffix("FIN\n")) }
    }

    @Test fun jamaisUnCodeNiUnBrouillon() {
        val q = Fournisseur.requeteSms(1_798_000_000_000)
        assertTrue(q.contains("contains_otp=0") && q.contains("type<>3") && q.contains("restricted=1"))
        assertTrue(Fournisseur.requeteMms(1_798_000_000_000).contains("date>=1798000000 ".trim()))
        assertTrue(Fournisseur.requeteParties(listOf(1, 2)).contains("mid IN (1,2)"))
    }

    /** Le message versé par un script ou lu par une autre voie, à un espace près, est reconnu ; un autre texte, non. */
    @Test fun unEspaceEnPlusNeFaitPasUnDoublon() {
        val voulu = Contrat.message(1_798_397_370_727, "+33600000001", "2", "Bonjour \nRobert ", "", "PIXEL_8_PRO")
        val verse = Contrat.message(1_798_397_370_727, "+33600000001", "2", "Bonjour\nRobert", "", "PIXEL_8_PRO") + ("id" to "r1")
        assertFalse(voulu["idSource"] == verse["idSource"])
        assertEquals(0, Contrat.planifier("textMessages", listOf(voulu), listOf(verse), emptyMap()).creations.size)
        val autre = Contrat.message(1_798_397_370_727, "+33600000001", "2", "Bonsoir Robert", "", "PIXEL_8_PRO")
        assertEquals(1, Contrat.planifier("textMessages", listOf(autre), listOf(verse), emptyMap()).creations.size)
    }
}
