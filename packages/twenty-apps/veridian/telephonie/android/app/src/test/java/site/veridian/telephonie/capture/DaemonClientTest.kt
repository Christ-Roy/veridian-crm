package site.veridian.telephonie.capture

import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Les réponses du démon lues depuis des octets : une liste sans sa fin, une copie coupée, un fichier absent. */
class DaemonClientTest {
    @get:Rule
    val dossier = TemporaryFolder()

    private fun entree(texte: String) = ByteArrayInputStream(texte.toByteArray(Charsets.UTF_8))

    @Test
    fun uneListeSansFinNestPasUneReponse() {
        val r = DaemonClient.lireListe(entree("telephonie_rec_1765012345678_in.dat\n"))
        assertTrue(r is Lecture.NonAbouti)
    }

    @Test
    fun uneListeAvecSaFinEstComplete() {
        val r = DaemonClient.lireListe(entree("telephonie_rec_1765012345678_in.dat\nend 1\n"))
        assertEquals(listOf("telephonie_rec_1765012345678_in.dat"), (r as Lecture.Ok).valeur)
    }

    @Test
    fun uneFinAnnoncantAutreChoseQueCeQuiArrivaNestPasComplete() {
        val r = DaemonClient.lireListe(entree("telephonie_rec_1765012345678_in.dat\nend 2\n"))
        assertTrue(r is Lecture.NonAbouti)
    }

    @Test
    fun uneListeVideAvecFin() {
        val r = DaemonClient.lireListe(entree("end 0\n"))
        assertEquals(emptyList<String>(), (r as Lecture.Ok).valeur)
    }

    @Test
    fun unFichierAbsentDuDemonEstUnEchecConnu() {
        val cible = File(dossier.root, "absent.dat")
        val r = DaemonClient.lireCopie(DataInputStream(entree("gone")), cible)
        assertTrue(r is Lecture.Echec)
        assertFalse(cible.exists())
    }

    @Test
    fun uneCopieCompleteEstEcriteEtMesuree() {
        val cible = File(dossier.root, "complet.dat")
        // Longueur de 6 octets sur huit (big-endian), puis « opus » et deux octets.
        val reponse = byteArrayOf(0, 0, 0, 0, 0, 0, 0, 6) + "opus".toByteArray() + byteArrayOf(1, 2)
        val r = DaemonClient.lireCopie(DataInputStream(ByteArrayInputStream(reponse)), cible)
        assertEquals(6L, (r as Lecture.Ok).valeur)
        assertArrayEquals("opus".toByteArray() + byteArrayOf(1, 2), cible.readBytes())
    }

    @Test
    fun uneCopieCoupeeNeLaisseRienEtNEffaceRien() {
        val cible = File(dossier.root, "coupe.dat")
        // Annonce de 10 octets, seulement 6 arrivés : le démon garde le fichier, l'app n'en garde aucun morceau.
        val reponse = byteArrayOf(0, 0, 0, 0, 0, 0, 0, 10) + "opus".toByteArray() + byteArrayOf(1, 2)
        val r = DaemonClient.lireCopie(DataInputStream(ByteArrayInputStream(reponse)), cible)
        assertTrue(r is Lecture.NonAbouti)
        assertFalse(cible.exists())
    }

    @Test
    fun uneReponseSansLongueurVientDUnDemonAncien() {
        val cible = File(dossier.root, "ancien.dat")
        val r = DaemonClient.lireCopie(DataInputStream(entree("opus0000000000")), cible)
        assertTrue(r is Lecture.Echec)
    }
}
