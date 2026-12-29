package site.veridian.telephonie.contrat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EffacementTest {
    private val stem = "20261228_101500_in"
    private val texte = "[ 0.0- 2.1] Bonjour, c'est un essai.\n"
    private fun demande(le: Long = 0) = Effacement.Demande(stem, "https://essai.example", le, Effacement.empreinte(texte))
    private fun fiche(id: String, vararg labels: String, transcription: String? = null) = mapOf<String, Any?>("id" to id,
        "enregistrement" to labels.map { mapOf("fileId" to "f-$it", "label" to it, "extension" to ".ogg") }, "transcription" to transcription)

    @Test fun leSonEtLeTexteQuittentLaFicheDeCetAppel() {
        val r = Effacement.retraits(demande(), listOf(fiche("a", "$stem.ogg", transcription = texte)))
        assertEquals(mapOf("a" to mapOf("enregistrement" to emptyList<Any>(), "transcription" to "", "moteurTranscription" to "",
            "sourceTranscription" to null)), r)
    }

    /** Deux appels la même minute : l'autre garde tout. Le nom entier est comparé, pas son début. */
    @Test fun unAutreAppelNEstJamaisTouche() {
        val r = Effacement.retraits(demande(), listOf(
            fiche("b", "20261228_101530_in.ogg", transcription = "Un autre appel"), fiche("c", "20261228_101500_int.ogg"), fiche("d")))
        assertTrue(r.isEmpty())
    }

    @Test fun lesAutresFichiersDeLaFicheRestent() {
        val r = Effacement.retraits(demande(), listOf(fiche("a", "$stem.ogg", "20261228_101500_out.ogg")))
        assertEquals(listOf(mapOf("fileId" to "f-20261228_101500_out.ogg", "label" to "20261228_101500_out.ogg")), r["a"]!!["enregistrement"])
        assertFalse(r["a"]!!.containsKey("transcription"))
    }

    /** Le texte part avant le fichier : une fiche qui n'a que le texte est reconnue à son empreinte. */
    @Test fun leTexteSeulEstRetire() {
        val r = Effacement.retraits(demande(), listOf(fiche("a", transcription = texte.trim())))
        assertEquals("", r["a"]!!["transcription"])
        assertFalse(r["a"]!!.containsKey("enregistrement"))
    }

    @Test fun sansTexteConnuAucuneFicheSansFichierNEstTouchee() {
        assertNull(Effacement.empreinte("  \n"))
        assertTrue(Effacement.retraits(Effacement.Demande(stem, "x", 0), listOf(fiche("a", transcription = ""), fiche("b", transcription = "x"))).isEmpty())
    }

    @Test fun laDemandeRestePendantQuUnEnvoiPeutEncoreSePoser() {
        assertFalse(Effacement.finie(demande(), Effacement.GARDE_MS - 1, reste = false))
        assertFalse(Effacement.finie(demande(), Effacement.GARDE_MS + 1, reste = true))
        assertTrue(Effacement.finie(demande(), Effacement.GARDE_MS + 1, reste = false))
    }

    @Test fun leFiltreViseCeTelephoneAutourDeLAppel() {
        assertEquals("and(appareil[eq]:PIXEL,debutLe[gte]:\"2026-12-28T09:12:00Z\",debutLe[lte]:\"2026-12-28T09:18:00Z\")", Effacement.filtre(demande(), "PIXEL"))
        assertNull(Effacement.filtre(Effacement.Demande("pas-un-appel", "x", 0), "PIXEL"))
    }
}
