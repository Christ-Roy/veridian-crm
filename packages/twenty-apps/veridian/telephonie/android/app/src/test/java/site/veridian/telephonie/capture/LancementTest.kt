package site.veridian.telephonie.capture

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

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

    @Test
    fun laCommandeAttendLeDemarrageAvantDeFermerLaSession() {
        val apresDemon = demarrage.commande.substring(demarrage.commande.indexOf("app_process"))
        assertTrue(apresDemon.contains("until [ -s /data/local/tmp/telephonie-capture.out ]"))
        assertTrue(apresDemon.endsWith("exit 1; fi"))
    }

    /** Un démon lent (4 s avant d'écrire) doit passer : la session attend sa sortie, sans délai fixe. */
    @Test
    fun unDemonLentEstAttenduEtLaCommandeRendLaMainApresLui() {
        val sortie = File.createTempFile("telephonie-sortie", ".out").apply { delete() }
        val script = "(sleep 4; echo pret > ${sortie.absolutePath}) & " + Lancement.attente(sortie.absolutePath)
        val rendu = ProcessBuilder("sh", "-c", script).redirectErrorStream(true).start()
        val texte = rendu.inputStream.bufferedReader().readText().trim()
        assertEquals(0, rendu.waitFor())
        assertEquals(Lancement.SIGNAL_LANCE, texte)
        assertTrue("le démon lent n'a pas fini d'écrire avant que la commande rende la main", sortie.readText().contains("pret"))
        sortie.delete()
    }

    /** Un démon qui n'écrit jamais : refus explicite, pas un faux « lancé ». */
    @Test
    fun unDemonMuetEstRefuseExplicitement() {
        val sortie = File.createTempFile("telephonie-muet", ".out").apply { delete() }
        val rendu = ProcessBuilder("sh", "-c", Lancement.attente(sortie.absolutePath)).redirectErrorStream(true).start()
        val texte = rendu.inputStream.bufferedReader().readText().trim()
        assertEquals(1, rendu.waitFor())
        assertEquals("demarrage-non-confirme", texte)
        sortie.delete()
    }
}
