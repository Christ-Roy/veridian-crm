package site.veridian.telephonie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import site.veridian.telephonie.Accueil.Action
import site.veridian.telephonie.Accueil.Entree
import site.veridian.telephonie.Accueil.Signe
import site.veridian.telephonie.Accueil.Ton

/** L'accueil : quel état, quel bouton, quel texte. Aucun téléphone requis. */
class AccueilTest {
    private fun tout(
        autorisations: List<String> = emptyList(),
        configure: Boolean = true,
        reconnexion: String? = null,
        preparation: String? = null,
        enregistreur: Boolean = true,
        batterie: Boolean = true,
        envois: List<Accueil.Envoi> = listOf(Accueil.Envoi("18:40", "Appel")),
    ) = Entree(autorisations, configure, reconnexion, preparation, "veridian-4", enregistreur, batterie, envois)

    @Test
    fun toutFonctionneQuandRienNeManque() {
        val v = Accueil.decrire(tout())
        assertEquals(Ton.OK, v.ton)
        assertEquals("Tout fonctionne", v.titre)
        assertNull(v.action)
        assertNull(v.libelleAction)
        assertEquals(0, v.aRegler)
        assertEquals(Signe.OK, v.cartes[0].signe)
        assertEquals("Connecté à veridian-4 ✓", v.cartes[2].texte)
    }

    @Test
    fun uneAutorisationDonneSonBoutonDemandeSysteme() {
        val v = Accueil.decrire(tout(autorisations = listOf("journal d'appels")))
        assertEquals(Ton.A_REGLER, v.ton)
        assertEquals("1 chose à régler", v.titre)
        assertEquals(Action.AUTORISER, v.action)
        assertEquals("Autoriser", v.libelleAction)
        assertTrue(v.detail.contains("journal d'appels"))
    }

    @Test
    fun leCrmDeconnectepasseAvantLesAutorisations() {
        val v = Accueil.decrire(tout(autorisations = listOf("SMS"), reconnexion = "jeton refusé"))
        assertEquals("2 choses à régler", v.titre)
        assertEquals(Action.CONNECTER, v.action)
        assertEquals("Se reconnecter à Twenty", v.libelleAction)
        assertEquals(Signe.ATTENTION, v.cartes[2].signe)
        assertEquals("Nouvelle connexion nécessaire", v.cartes[2].texte)
    }

    @Test
    fun uneAppPasEncoreActiveCotéCrmProposeReessayer() {
        val v = Accueil.decrire(tout(preparation = "Twenty n'a pas encore activé l'app."))
        assertEquals(Action.REESSAYER, v.action)
        assertEquals("Twenty n'a pas encore activé l'app.", v.detail)
    }

    @Test
    fun sansConnexionOnProposeDAbordLaConnexion() {
        val v = Accueil.decrire(tout(configure = false, enregistreur = false))
        assertEquals(Action.CONNECTER, v.action)
        assertEquals("Se connecter à Twenty", v.libelleAction)
        assertEquals(2, v.aRegler)
        assertEquals("Pas encore connecté", v.cartes[2].texte)
    }

    @Test
    fun enregistreurPasEnRouteProposeSaMiseEnRoute() {
        val v = Accueil.decrire(tout(enregistreur = false))
        assertEquals(Action.MISE_EN_ROUTE, v.action)
        assertEquals("Mettre en route", v.libelleAction)
        assertEquals("Pas en route", v.cartes[1].texte)
        assertEquals(Signe.ATTENTION, v.cartes[1].signe)
    }

    @Test
    fun batterieProposeLaLevee() {
        val v = Accueil.decrire(tout(batterie = false))
        assertEquals(Action.BATTERIE, v.action)
        assertEquals("Laisser l'app active", v.libelleAction)
    }

    @Test
    fun sansEnvoiLaCarteDisAucunEnvoi() {
        val v = Accueil.decrire(tout(envois = emptyList()))
        assertEquals("Aucun envoi pour l'instant.", v.cartes[0].texte)
        assertEquals(Signe.NEUTRE, v.cartes[0].signe)
        assertEquals(Ton.OK, v.ton)
    }

    @Test
    fun lesTroisDerniersEnvoisSeulementAvecLaCoche() {
        val envois = (1..5).map { Accueil.Envoi("18:0$it", "Appel") }
        val texte = Accueil.decrire(tout(envois = envois)).cartes[0].texte
        assertEquals(3, texte.lines().size)
        assertTrue(texte.lines().all { it.endsWith("✓") })
    }

    @Test
    fun aucunJargonDansLesTextesAffiches() {
        val interdits = Regex("\\b(démon|demon|manifeste|adb|port|file|shell|daemon|socket)\\b", RegexOption.IGNORE_CASE)
        val scenarios = listOf(
            tout(),
            tout(autorisations = listOf("SMS"), reconnexion = "x", enregistreur = false, batterie = false),
            tout(configure = false, preparation = "Twenty n'a pas encore activé l'app."),
        )
        for (e in scenarios) {
            val v = Accueil.decrire(e)
            val textes = listOf(v.titre, v.detail, v.libelleAction.orEmpty()) + v.cartes.flatMap { listOf(it.titre, it.texte) }
            textes.forEach { assertTrue("jargon dans « $it »", !interdits.containsMatchIn(it)) }
        }
    }
}
