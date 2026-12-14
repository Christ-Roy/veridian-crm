package site.veridian.telephonie

import org.junit.Assert.assertEquals
import org.junit.Test
import site.veridian.telephonie.AlerteProblemes.Action

/** Une alerte par problème, jamais répétée tant qu'il dure (Robert, 14/12/2026 : spam de notifications). */
class AlerteProblemesTest {
    private val wifi = "L'enregistrement des appels s'est arrêté au redémarrage du téléphone"
    private val crm = "Votre CRM ne répond pas"

    @Test
    fun unProblemeNeufSonneUneFois() {
        val d = AlerteProblemes.decider(listOf(wifi), emptySet())
        assertEquals(Action.SONNER, d.action)
        assertEquals(setOf(wifi), d.dejaSignales)
    }

    @Test
    fun leMemeProblemeAChaqueVerificationNeSonnePlus() {
        var deja = emptySet<String>()
        val actions = (1..20).map { AlerteProblemes.decider(listOf(wifi), deja).also { deja = it.dejaSignales }.action }
        assertEquals(1, actions.count { it == Action.SONNER })
    }

    @Test
    fun unEtatQuiOscilleEntreDeuxProblemesNeSonnePasEnBoucle() {
        var deja = emptySet<String>()
        val mort = "L'enregistrement des appels est arrêté"
        val actions = (1..10).flatMap { listOf(listOf(mort), listOf(wifi)) }
            .map { AlerteProblemes.decider(it, deja).also { d -> deja = d.dejaSignales }.action }
        assertEquals(2, actions.count { it == Action.SONNER })
    }

    @Test
    fun unSecondProblemeSonneSansResonnerLePremier() {
        val d = AlerteProblemes.decider(listOf(wifi, crm), setOf(wifi))
        assertEquals(Action.SONNER, d.action)
        assertEquals(setOf(wifi, crm), d.dejaSignales)
    }

    @Test
    fun toutRegleEffaceEtLeProblemeRevenuSonneDeNouveau() {
        val regle = AlerteProblemes.decider(emptyList(), setOf(wifi))
        assertEquals(Action.EFFACER, regle.action)
        assertEquals(Action.SONNER, AlerteProblemes.decider(listOf(wifi), regle.dejaSignales).action)
    }

    @Test
    fun rienAEffacerQuandRienNaSonne() {
        assertEquals(Action.RIEN, AlerteProblemes.decider(emptyList(), emptySet()).action)
    }
}
