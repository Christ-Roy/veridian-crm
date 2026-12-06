package site.veridian.telephonie.capture

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Le jeton du démon ne doit figurer ni dans la ligne de commande du shell (ps), ni dans ce que l'app journalise. */
class LancementTest {
    private val jeton = "f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f"

    private val demarrage = Lancement.demarrage(
        jeton = jeton,
        port = Identite.PORT_DEMON,
        jar = "/data/local/tmp/telephonie-capture.jar",
        sortie = "/data/local/tmp/telephonie-capture.out",
    )

    @Test
    fun laLigneDeCommandeNeContientPasLeJeton() {
        assertFalse(demarrage.commande.contains(jeton))
        assertFalse(demarrage.commande.contains("JEMREC_TOKEN="))
    }

    @Test
    fun leJetonPartDansUnFichierPrivePasSurLEntreeStandard() {
        assertEquals(Lancement.FICHIER_JETON, demarrage.fichierJeton)
        assertArrayEquals("$jeton\n".toByteArray(Charsets.UTF_8), demarrage.jeton)
        assertFalse(demarrage.commande.contains("<<"))
    }

    @Test
    fun laCommandeLitLeFichierEtLEffaceAvantLeDemon() {
        val lecture = demarrage.commande.indexOf("read -r JEMREC_TOKEN < ${Lancement.FICHIER_JETON}")
        val effacement = demarrage.commande.indexOf("rm -f ${Lancement.FICHIER_JETON}")
        val demon = demarrage.commande.indexOf("app_process")
        assertTrue(lecture >= 0)
        assertTrue(lecture < effacement)
        assertTrue(effacement < demon)
        assertTrue(demarrage.commande.contains("export JEMREC_TOKEN;"))
        assertTrue(demarrage.commande.contains("app_process / ${Lancement.CLASSE} ${Identite.PORT_DEMON}"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun unJetonVideEstRefuse() {
        Lancement.demarrage("", Identite.PORT_DEMON, "/x.jar", "/x.out")
    }
}
