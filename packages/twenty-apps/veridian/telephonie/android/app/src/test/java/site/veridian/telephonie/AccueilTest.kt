package site.veridian.telephonie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import site.veridian.telephonie.Accueil.Action
import site.veridian.telephonie.Accueil.Signe
import site.veridian.telephonie.Accueil.Ton

/** L'accueil, lu depuis EtatGlobal : quel état, quel bouton, quel texte. Aucun téléphone requis. */
class AccueilTest {
    private fun etat(
        permissions: Boolean = true,
        batterie: Boolean = true,
        demon: EtatDemon = EtatDemon.VIVANT,
        configure: Boolean = true,
        reconnexion: Boolean = false,
        crmPret: Boolean = true,
    ) = EtatGlobalCalcul.calculer(Entrees(permissions, batterie, demon, configure, reconnexion, crmPret, dernierEnvoiMs = null))

    private fun accueil(
        etat: EtatGlobal = etat(),
        manquantes: List<String> = emptyList(),
        envois: List<Accueil.Envoi> = listOf(Accueil.Envoi("18:40", "Appel")),
    ) = Accueil.Entree(etat, manquantes, "veridian-4", envois)

    @Test
    fun relieSansEnvoiProposeDeCommencerLEnvoi() {
        val e = EtatGlobalCalcul.calculer(Entrees(true, true, EtatDemon.NON_ACTIVE, true, false, true, dernierEnvoiMs = null, envoi = false))
        val v = Accueil.decrire(accueil(etat = e))
        assertEquals(Ton.A_REGLER, v.ton)
        assertEquals(Action.ENVOI, v.action)
    }

    @Test
    fun toutFonctionneQuandEtatGlobalEstSansProbleme() {
        val v = Accueil.decrire(accueil())
        assertEquals(Ton.OK, v.ton)
        assertEquals("Tout fonctionne", v.titre)
        assertEquals(null, v.action)
        assertEquals(0, v.aRegler)
        assertEquals("Actif ✓", v.cartes[1].texte)
        assertEquals("Connecté à veridian-4 ✓", v.cartes[2].texte)
    }

    @Test
    fun uneAutorisationManquanteDonneLeBoutonDeDemandeSysteme() {
        val v = Accueil.decrire(accueil(etat = etat(permissions = false), manquantes = listOf("journal d'appels")))
        assertEquals(Ton.A_REGLER, v.ton)
        assertEquals("1 chose à régler", v.titre)
        assertEquals(Action.AUTORISER, v.action)
        assertEquals("Accorder les autorisations", v.libelleAction)
        assertTrue(v.detail.contains("journal d'appels"))
    }

    @Test
    fun lesReglagesGardentLOrdreDEtatGlobal() {
        // Démon arrêté et CRM à reconnecter : EtatGlobal range le démon avant le CRM, l accueil le suit.
        val v = Accueil.decrire(accueil(etat = etat(demon = EtatDemon.MORT, reconnexion = true)))
        assertEquals("2 choses à régler", v.titre)
        assertEquals(Action.MISE_EN_ROUTE, v.action)
        assertEquals("Nouvelle connexion nécessaire", v.cartes[2].texte)
        assertEquals(Signe.ATTENTION, v.cartes[2].signe)
    }

    @Test
    fun uneReconnexionAuCrmProposeSaConnexion() {
        val v = Accueil.decrire(accueil(etat = etat(reconnexion = true)))
        assertEquals(Action.CONNECTER, v.action)
        assertEquals("Se reconnecter à Twenty", v.libelleAction)
    }

    @Test
    fun unCrmQuiNeRepondPasProposeReessayer() {
        val v = Accueil.decrire(accueil(etat = etat(crmPret = false)))
        assertEquals(Action.REESSAYER, v.action)
        assertEquals("Réessayer", v.libelleAction)
        assertEquals("Votre CRM ne répond pas", v.cartes[2].texte)
    }

    @Test
    fun sansConnexionOnProposeDAbordLaConnexion() {
        val v = Accueil.decrire(accueil(etat = etat(configure = false)))
        assertEquals(Action.CONNECTER, v.action)
        assertEquals("Se connecter à Twenty", v.libelleAction)
        assertEquals("Pas encore connecté", v.cartes[2].texte)
    }

    @Test
    fun enregistreurArreteProposeSaRelance() {
        val v = Accueil.decrire(accueil(etat = etat(demon = EtatDemon.MORT)))
        assertEquals(Action.MISE_EN_ROUTE, v.action)
        assertEquals("Relancer l'enregistrement", v.libelleAction)
        assertEquals("Arrêté", v.cartes[1].texte)
        assertEquals(Signe.ATTENTION, v.cartes[1].signe)
    }

    @Test
    fun enregistreurArreteSansWifiDitDeSeConnecterAuWifiEtPasDeRefaireLaMiseEnRoute() {
        val v = Accueil.decrire(accueil(etat = etat(demon = EtatDemon.ATTEND_WIFI)))
        assertEquals(Ton.A_REGLER, v.ton)
        assertEquals(Action.WIFI, v.action)
        assertEquals("Ouvrir le Wi-Fi", v.libelleAction)
        assertTrue(v.detail, v.detail.contains("Wi-Fi") && v.detail.contains("repart"))
        assertTrue(v.detail, !v.detail.contains("mise en route", ignoreCase = true))
        assertEquals("Arrêté, repart en Wi-Fi", v.cartes[1].texte)
        assertEquals(Signe.ATTENTION, v.cartes[1].signe)
    }

    @Test
    fun enregistreurPasEncoreVerifieNeDitPasToutFonctionne() {
        val v = Accueil.decrire(accueil(etat = etat(demon = EtatDemon.INCONNU)))
        assertEquals(Ton.A_REGLER, v.ton)
        assertEquals("Pas encore vérifié", v.cartes[1].texte)
        assertEquals(Signe.ATTENTION, v.cartes[1].signe)
    }

    @Test
    fun batterieProposeLaLevee() {
        val v = Accueil.decrire(accueil(etat = etat(batterie = false)))
        assertEquals(Action.BATTERIE, v.action)
        assertEquals("Laisser l'app active", v.libelleAction)
    }

    @Test
    fun sansEnvoiLaCarteDisAucunEnvoi() {
        val v = Accueil.decrire(accueil(envois = emptyList()))
        assertEquals("Aucun envoi pour l'instant.", v.cartes[0].texte)
        assertEquals(Signe.NEUTRE, v.cartes[0].signe)
    }

    @Test
    fun lesTroisDerniersEnvoisSeulementAvecLaCoche() {
        val envois = (1..5).map { Accueil.Envoi("18:0$it", "Appel") }
        val texte = Accueil.decrire(accueil(envois = envois)).cartes[0].texte
        assertEquals(3, texte.lines().size)
        assertTrue(texte.lines().all { it.endsWith("✓") })
    }

    @Test
    fun aucunJargonDansLesTextesAffiches() {
        val interdits = Regex("\\b(démon|demon|manifeste|adb|port|file|shell|daemon|socket)\\b", RegexOption.IGNORE_CASE)
        val scenarios = listOf(
            accueil(),
            accueil(etat = etat(permissions = false, batterie = false, demon = EtatDemon.MORT, reconnexion = true),
                manquantes = listOf("SMS et MMS")),
            accueil(etat = etat(configure = false)),
            accueil(etat = etat(demon = EtatDemon.ATTEND_WIFI)),
            accueil(etat = etat(crmPret = false)),
        )
        for (e in scenarios) {
            val v = Accueil.decrire(e)
            val textes = listOf(v.titre, v.detail, v.libelleAction.orEmpty()) + v.cartes.flatMap { listOf(it.titre, it.texte) }
            textes.forEach { assertTrue("jargon dans « $it »", !interdits.containsMatchIn(it)) }
        }
    }

    @Test
    fun quandToutVaUneSeuleLigneSuffit() {
        assertEquals("Tout fonctionne ✓  ·  veridian-4  ·  dernier envoi 18:40", Accueil.ligneEtat(accueil()))
        assertEquals("Tout fonctionne ✓  ·  veridian-4", Accueil.ligneEtat(accueil(envois = emptyList())))
    }
}
