package site.veridian.telephonie.capture

import org.junit.Assert.assertEquals
import org.junit.Test

class AccesRegleTest {
    @Test
    fun laConnexionDemandeLeScopeApiSeul() {
        // L'app ne lit jamais le profil : « profile » n'est pas demandé (le scope api ouvre les données du rôle).
        assertEquals("api", AccesRegle.SCOPE)
    }

    @Test
    fun unAppareilAvecUneCleApiDoitSeReconnecter() {
        assertEquals(true, AccesRegle.doitReconnecter("cle"))
        assertEquals(false, AccesRegle.doitReconnecter("oauth"))
    }
}
