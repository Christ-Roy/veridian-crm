package site.veridian.telephonie.capture

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent

/**
 * Saisie du code d'association dans le volet de notifications, pendant que le dialogue « Associer l'appareil avec un
 * code » reste ouvert dans les réglages.
 *
 * Pourquoi pas une fenêtre ou un écran de l'app : le port d'appairage d'Android ferme dès que le dialogue passe en
 * arrière-plan (mesuré sur émulateur : ECONNREFUSED). Le volet de notifications, lui, se pose par-dessus les réglages
 * sans les quitter : le dialogue reste au premier plan. Même principe que JemRec (setup/PairingNotification.kt,
 * Apache-2.0) et Shizuku.
 *
 * La réponse directe (RemoteInput) remet le code au service [AppairageService], qui appaire sur 127.0.0.1 (ce
 * téléphone), port trouvé par mDNS ou saisi en secours.
 */
object SaisieCodeNotification {
    const val ID = 21
    const val CLE = "code_association"
    private const val CANAL = "appairage"

    fun construire(ctx: Context, texte: String, saisie: Boolean): Notification {
        val gestionnaire = ctx.getSystemService(NotificationManager::class.java)
        gestionnaire.createNotificationChannel(
            NotificationChannel(CANAL, "Association du téléphone", NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(null, null)
                setShowBadge(false)
            }
        )
        val b = Notification.Builder(ctx, CANAL)
            .setContentTitle("Téléphonie CRM : association")
            .setContentText(texte)
            .setStyle(Notification.BigTextStyle().bigText(texte))
            .setSmallIcon(android.R.drawable.ic_menu_send)
            .setOnlyAlertOnce(true)
            .setOngoing(saisie)
            // Sans groupe à elle, Android la range avec celle du service et cache « Taper le code » (29/12/2026).
            .setGroup(CANAL)
        if (saisie) {
            val entree = RemoteInput.Builder(CLE).setLabel("Code à 6 chiffres").build()
            // MUTABLE : le système écrit la saisie dans l'intention avant de la livrer.
            val action = PendingIntent.getForegroundService(
                ctx, 0, Intent(ctx, AppairageService::class.java),
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            b.addAction(
                Notification.Action.Builder(
                    android.graphics.drawable.Icon.createWithResource(ctx, android.R.drawable.ic_menu_send),
                    "Taper le code", action,
                ).addRemoteInput(entree).build()
            )
        }
        return b.build()
    }

    fun afficher(ctx: Context, texte: String, saisie: Boolean = true) {
        ctx.getSystemService(NotificationManager::class.java).notify(ID, construire(ctx, texte, saisie))
    }

    fun effacer(ctx: Context) = ctx.getSystemService(NotificationManager::class.java).cancel(ID)
}
