package site.veridian.telephonie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import site.veridian.telephonie.Historique.Appel
import site.veridian.telephonie.Historique.Fichier
import site.veridian.telephonie.Historique.Filtre
import site.veridian.telephonie.Historique.Sens
import site.veridian.telephonie.Historique.Statut
import java.time.LocalDate
import java.time.ZoneId

class HistoriqueTest {
    private val t0 = 1_797_000_000_000L
    private fun f(ms: Long, sens: Sens = Sens.ENTRANT) = Fichier(ms, sens, "/x/$ms.ogg", 50_000)

    @Test
    fun unFichierVaALAppelLePlusProcheDuMemeSens() {
        val a1 = Appel(t0, "+33611111111", "Alice", 30, Sens.ENTRANT)
        val a2 = Appel(t0 + 20_000, "+33622222222", "Bob", 30, Sens.SORTANT)
        val l = Historique.lignes(listOf(a1, a2), listOf(f(t0 + 15_000, Sens.ENTRANT)))
        assertEquals(Statut.ENREGISTRE, l.first { it.titre == "Alice" }.statut)
        assertEquals(Statut.NON_ENREGISTRE, l.first { it.titre == "Bob" }.statut)
    }

    @Test
    fun unAppelDecrocheSansFichierEstMontreCommePerdu() {
        val l = Historique.lignes(listOf(Appel(t0 + 3_600_000, "+33611111111", null, 49, Sens.ENTRANT)), listOf(f(t0)))
        val perdu = l.first { it.numero != null }
        assertEquals(Statut.NON_ENREGISTRE, perdu.statut)
        assertNull(perdu.fichier)
    }

    @Test
    fun lesAppelsAvantLePremierEnregistrementNeSontPasPerdus() {
        val l = Historique.lignes(listOf(Appel(t0 - 86_400_000, "+33611111111", "Alice", 60, Sens.ENTRANT)), listOf(f(t0)))
        assertEquals(Statut.AVANT_ENREGISTREMENT, l.first { it.titre == "Alice" }.statut)
        assertEquals(1, Historique.filtrer(l, "", Filtre.TOUS).size)
    }

    @Test
    fun unAppelManqueNApparaitPas() {
        val l = Historique.lignes(listOf(Appel(t0, "+33611111111", "Alice", 0, Sens.ENTRANT)), emptyList())
        assertEquals(0, l.size)
    }

    @Test
    fun unFichierSansAppelResteVisible() {
        val l = Historique.lignes(emptyList(), listOf(f(t0)))
        assertEquals("Numéro inconnu", l.single().titre)
        assertEquals(Statut.ENREGISTRE, l.single().statut)
    }

    @Test
    fun deuxFichiersNeVontJamaisAuMemeAppel() {
        val a = Appel(t0, "+33611111111", "Alice", 30, Sens.ENTRANT)
        val l = Historique.lignes(listOf(a), listOf(f(t0 + 1_000), f(t0 + 2_000)))
        assertEquals(2, l.count { it.fichier != null })
        assertEquals(1, l.count { it.titre == "Alice" })
    }

    @Test
    fun laRechercheTrouveNomSansAccentEtNumeroNational() {
        val l = Historique.lignes(listOf(Appel(t0, "+33612345678", "Hélène Durand", 30, Sens.ENTRANT),
            Appel(t0 + 1, "+33699999999", "Marc", 30, Sens.ENTRANT)), listOf(f(t0)))
        assertEquals("Hélène Durand", Historique.filtrer(l, "helene", Filtre.TOUS).single().titre)
        assertEquals("Hélène Durand", Historique.filtrer(l, "06 12 34", Filtre.TOUS).single().titre)
        assertEquals("Marc", Historique.filtrer(l, "", Filtre.NON_ENREGISTRES).single().titre)
        assertEquals("Hélène Durand", Historique.filtrer(l, "", Filtre.ENREGISTRES).single().titre)
    }

    @Test
    fun lesJoursSontNommesEtTriesDuPlusRecent() {
        val zone = ZoneId.of("Europe/Paris")
        val auj = LocalDate.of(2026, 12, 14)
        assertEquals("Aujourd'hui", Historique.libelleJour(auj, auj))
        assertEquals("Hier", Historique.libelleJour(auj.minusDays(1), auj))
        assertEquals("Samedi 12 décembre", Historique.libelleJour(auj.minusDays(2), auj))
        assertEquals("Lundi 15 décembre 2025", Historique.libelleJour(LocalDate.of(2025, 12, 15), auj))
        val l = Historique.lignes(emptyList(), listOf(f(t0), f(t0 + 2 * 86_400_000L)))
        val jours = Historique.parJour(l, t0 + 2 * 86_400_000L, zone)
        assertEquals(listOf("Aujourd'hui", jours[1].libelle), jours.map { it.libelle })
        assertEquals(2, jours.size)
    }

    @Test
    fun dureesEtChronos() {
        assertEquals("4 s", Historique.duree(4))
        assertEquals("1 min 05", Historique.duree(65))
        assertEquals("1 h 02 min", Historique.duree(3725))
        assertEquals("0:07", Historique.chrono(7_400))
        assertEquals("1:02:03", Historique.chrono(3_723_000))
    }

    @Test
    fun resumeEtVitesses() {
        val l = Historique.lignes(listOf(Appel(t0 + 3_600_000, "+33611111111", "A", 49, Sens.ENTRANT)), listOf(f(t0)))
        assertEquals("1 enregistrement, 0,1 Mo · 1 appel non enregistré", Historique.resume(l))
        assertEquals(1.25f, Historique.vitesseSuivante(1f))
        assertEquals(1f, Historique.vitesseSuivante(2f))
        assertEquals("1,5×", Historique.libelleVitesse(1.5f))
        assertEquals("2×", Historique.libelleVitesse(2f))
    }
}
