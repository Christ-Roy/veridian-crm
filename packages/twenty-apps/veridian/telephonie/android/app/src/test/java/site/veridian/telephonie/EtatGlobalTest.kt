package site.veridian.telephonie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EtatGlobalTest {
    private val tout = Entrees(
        permissions = true, batterie = true, demon = EtatDemon.VIVANT, crmConfigure = true,
        reconnexion = false, crmPret = true, dernierEnvoiMs = 1_000L,
    )

    @Test
    fun toutVertDonneToutFonctionne() {
        val e = EtatGlobalCalcul.calculer(tout)
        assertTrue(e.toutFonctionne)
        assertEquals(EtatCrm.CONNECTE, e.crm)
        assertEquals(1_000L, e.dernierEnvoiMs)
    }

    @Test
    fun uneAutorisationRetireeDemandeLAutorisation() {
        val e = EtatGlobalCalcul.calculer(tout.copy(permissions = false))
        assertFalse(e.toutFonctionne)
        assertEquals(listOf(Reparation.AUTORISATIONS), e.problemes.map { it.reparation })
    }

    @Test
    fun unDemonMortDemandeSaRelance() {
        val e = EtatGlobalCalcul.calculer(tout.copy(demon = EtatDemon.MORT))
        assertEquals(listOf(Reparation.DEMON), e.problemes.map { it.reparation })
    }

    @Test
    fun unDemonQuiAttendLeWifiDemandeLeWifiEtNonUneRelance() {
        val e = EtatGlobalCalcul.calculer(tout.copy(demon = EtatDemon.ATTEND_WIFI))
        assertFalse(e.toutFonctionne)
        assertEquals(listOf(Reparation.WIFI), e.problemes.map { it.reparation })
        assertEquals("Arrêté, repart en Wi-Fi", e.enregistrement)
    }

    @Test
    fun unWifiNonAutoriseDitLaCaseACocherEtPasDeRefaireLaMiseEnRoute() {
        val e = EtatGlobalCalcul.calculer(tout.copy(demon = EtatDemon.WIFI_A_AUTORISER))
        assertFalse(e.toutFonctionne)
        assertEquals(listOf(Reparation.DEBOGAGE), e.problemes.map { it.reparation })
        assertTrue(e.problemes.single().titre.contains("Toujours autoriser sur ce réseau"))
        assertEquals("Arrêté, Wi-Fi à autoriser", e.enregistrement)
    }

    @Test
    fun unDemonInconnuEstUnProblemeEtNEstPasDitActif() {
        val e = EtatGlobalCalcul.calculer(tout.copy(demon = EtatDemon.INCONNU))
        assertFalse(e.toutFonctionne)
        assertEquals(listOf(Reparation.DEMON), e.problemes.map { it.reparation })
        assertEquals(EtatGlobalCalcul.LIBELLE_NON_VERIFIE, e.enregistrement)
    }

    /** Le démon qui répond donne « Actif ✓ » ; « tout fonctionne » ne va qu'avec un démon vivant, ou un
     *  enregistrement jamais activé (facultatif). */
    @Test
    fun laCarteEtLaDecisionNeSeContredisentJamais() {
        for (demon in EtatDemon.entries) for (permissions in listOf(true, false)) for (batterie in listOf(true, false))
            for (crmConfigure in listOf(true, false)) for (reconnexion in listOf(true, false)) for (crmPret in listOf(true, false)) {
                val e = EtatGlobalCalcul.calculer(tout.copy(demon = demon, permissions = permissions, batterie = batterie,
                    crmConfigure = crmConfigure, reconnexion = reconnexion, crmPret = crmPret))
                val actif = e.enregistrement == EtatGlobalCalcul.LIBELLE_ACTIF
                assertEquals("démon $demon", demon == EtatDemon.VIVANT, actif)
                if (demon !in setOf(EtatDemon.VIVANT, EtatDemon.NON_ACTIVE)) assertFalse("tout fonctionne avec démon $demon", e.toutFonctionne)
            }
    }

    @Test
    fun unEnregistrementJamaisActiveNEstPasUnProbleme() {
        val e = EtatGlobalCalcul.calculer(tout.copy(demon = EtatDemon.NON_ACTIVE))
        assertTrue(e.toutFonctionne)
        assertEquals(EtatGlobalCalcul.LIBELLE_NON_ACTIVE, e.enregistrement)
    }

    @Test
    fun relieSansEnvoiNEstPasToutFonctionne() {
        assertEquals(listOf(Reparation.ENVOI), EtatGlobalCalcul.calculer(tout.copy(envoi = false)).problemes.map { it.reparation })
        val sansCrm = EtatGlobalCalcul.calculer(tout.copy(envoi = false, crmConfigure = false))
        assertEquals("la connexion d'abord", listOf(Reparation.CRM), sansCrm.problemes.map { it.reparation })
    }

    @Test
    fun uneReconnexionDemandeLeCrm() {
        val e = EtatGlobalCalcul.calculer(tout.copy(reconnexion = true))
        assertEquals(EtatCrm.RECONNEXION, e.crm)
        assertEquals(listOf(Reparation.CRM), e.problemes.map { it.reparation })
    }

    @Test
    fun unCrmInjoignableDemandeLeCrm() {
        val e = EtatGlobalCalcul.calculer(tout.copy(crmPret = false))
        assertEquals(EtatCrm.INJOIGNABLE, e.crm)
        assertEquals(listOf(Reparation.CRM), e.problemes.map { it.reparation })
    }

    @Test
    fun uneBatterieNonExemptéeEstUnProbleme() {
        val e = EtatGlobalCalcul.calculer(tout.copy(batterie = false))
        assertEquals(listOf(Reparation.BATTERIE), e.problemes.map { it.reparation })
    }

    @Test
    fun pasDeCrmConfigureDemandeLaConnexion() {
        val e = EtatGlobalCalcul.calculer(tout.copy(crmConfigure = false))
        assertEquals(EtatCrm.NON_CONFIGURE, e.crm)
        assertEquals(listOf(Reparation.CRM), e.problemes.map { it.reparation })
    }

    @Test
    fun plusieursProblemesSontTousListes() {
        val e = EtatGlobalCalcul.calculer(tout.copy(permissions = false, demon = EtatDemon.MORT, batterie = false))
        assertEquals(3, e.problemes.size)
    }
}
