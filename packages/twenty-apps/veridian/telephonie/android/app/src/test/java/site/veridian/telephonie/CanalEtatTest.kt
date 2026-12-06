package site.veridian.telephonie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class CanalEtatTest {
    @Test
    fun laNotificationEtatEstVisibleSansSon() {
        assertEquals(2, CanalEtat.IMPORTANCE)
    }

    @Test
    fun leCanalATUnIdentifiantNeufPourRelever_l_importance() {
        assertNotEquals(CanalEtat.ID_ANCIEN, CanalEtat.ID)
    }
}
