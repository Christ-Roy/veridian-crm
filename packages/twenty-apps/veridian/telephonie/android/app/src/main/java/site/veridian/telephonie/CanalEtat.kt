package site.veridian.telephonie

import android.app.NotificationManager

/**
 * Le canal de la notification d'état : visible dans le volet et sur l'écran verrouillé, sans son (importance LOW).
 * Android ne relève pas l'importance d'un canal existant : un identifiant neuf, et l'ancien canal est supprimé.
 */
object CanalEtat {
    const val ID = "etat-v2"
    const val ID_ANCIEN = "synchro"
    const val IMPORTANCE = NotificationManager.IMPORTANCE_LOW
}
