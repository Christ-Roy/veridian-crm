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

    private val brut = "[  0.0-  2.0] Bonjour, c'est Hélène.\n[ 65.4- 68.2] Je voulais un devis.\n"

    @Test
    fun leTexteSeLitSansSesReperesTechniques() {
        assertEquals("0:00  Bonjour, c'est Hélène.\n1:05  Je voulais un devis.", Historique.lisible(brut))
        assertEquals("Bonjour, c'est Hélène. Je voulais un devis.", Historique.extrait(brut))
        assertEquals("texte du serveur, sans repère", Historique.lisible("texte du serveur, sans repère"))
        assertEquals(20, Historique.extrait("mot ".repeat(50), 20).length)
        assertEquals("", Historique.extrait(""))
    }

    @Test
    fun chaqueAppelEnregistreDitOuEnEstSonTexte() {
        val l = Historique.lignes(emptyList(), listOf(f(t0))).single()
        assertEquals("Pas de texte pour cet appel", Historique.sousTitre(l))
        assertEquals("Texte en préparation", Historique.sousTitre(l.copy(texte = Historique.Texte("", enPreparation = true))))
        assertEquals("Bonjour, c'est Hélène. Je voulais un devis.", Historique.sousTitre(l.copy(texte = Historique.Texte(brut))))
        assertNull(Historique.sousTitre(l.copy(fichier = null)))
    }

    @Test
    fun laRechercheTrouveUnMotDitPendantLAppel() {
        val l = Historique.lignes(emptyList(), listOf(f(t0), f(t0 + 200_000)))
        val avec = listOf(l[0].copy(texte = Historique.Texte(brut)), l[1])
        assertEquals(1, Historique.filtrer(avec, "devis", Filtre.TOUS).size)
        assertEquals("les repères de temps ne se cherchent pas", 0, Historique.filtrer(avec, "68.2", Filtre.TOUS).size)
        assertEquals(0, Historique.filtrer(avec, "facture", Filtre.TOUS).size)
    }

    /** Effacé à la demande : ni compté comme perdu, ni listé « non enregistré » ; un autre appel sans fichier l'est toujours. */
    @Test
    fun unEnregistrementEffaceNEstPasUnAppelPerdu() {
        val appels = listOf(Historique.Appel(1_000_000, "0612345678", "A", 60, Historique.Sens.ENTRANT),
            Historique.Appel(9_000_000, "0612345678", "B", 60, Historique.Sens.ENTRANT))
        val ancien = Historique.Fichier(500_000, Historique.Sens.ENTRANT, "x.ogg", 10)
        val l = Historique.marquerEffaces(Historique.lignes(appels, listOf(ancien)), listOf(1_002_000L))
        assertEquals(Historique.Statut.EFFACE, l.first { it.titre == "A" }.statut)
        assertEquals(listOf("B"), Historique.filtrer(l, "", Historique.Filtre.NON_ENREGISTRES).map { it.titre })
        assertEquals(true, Historique.filtrer(l, "", Historique.Filtre.TOUS).any { it.titre == "A" })
    }
}
