package site.veridian.telephonie.capture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import site.veridian.telephonie.capture.Onboarding.Etape
import site.veridian.telephonie.capture.Onboarding.Etat

class OnboardingTest {
    private val tout = Etat(permissions = true, fichiers = true, batterie = true, miseAJour = true, enregistreur = true, crm = true)

    @Test
    fun toutPretSeulementSiChaqueEtapeEstVraie() {
        assertTrue(Onboarding.complet(tout))
        assertEquals(null, Onboarding.prochaine(tout))
    }

    @Test
    fun uneEtapeManquanteEmpecheTautPret() {
        assertFalse(Onboarding.complet(tout.copy(batterie = false)))
        assertFalse(Onboarding.complet(tout.copy(crm = false)))
    }

    @Test
    fun lOrdreAffichageEstRespecte() {
        val rien = Etat(false, false, false, false, false, false)
        assertEquals(listOf(Etape.PERMISSIONS, Etape.FICHIERS, Etape.BATTERIE, Etape.MISES_A_JOUR, Etape.ENREGISTREUR, Etape.CRM),
            Onboarding.manquantes(rien))
        assertEquals(Etape.FICHIERS, Onboarding.prochaine(tout.copy(permissions = true, fichiers = false)))
    }
}
