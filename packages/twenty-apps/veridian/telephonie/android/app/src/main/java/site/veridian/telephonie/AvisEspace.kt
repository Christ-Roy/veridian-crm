package site.veridian.telephonie

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

/** Le CRM vient de changer ce que ce téléphone envoie : son propriétaire est prévenu, sans son, et peut ouvrir les réglages. */
object AvisEspace {
    private const val ID = 5

    fun publier(ctx: Context, reglages: Reglages) {
        val texte = (if (reglages.espace.vide) "Votre CRM ne règle plus ce que ce téléphone envoie. " else "Réglé par votre CRM. ") +
            "Part maintenant : ${ceQuiPart(reglages)}."
        val ouvrir = PendingIntent.getActivity(ctx, ID, Intent(ctx, ReglagesActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        ctx.getSystemService(NotificationManager::class.java).notify(ID, Notification.Builder(ctx, CanalEtat.ID)
            .setSmallIcon(android.R.drawable.sym_action_call).setContentTitle("Ce qui part au CRM a changé").setContentText(texte)
            .setStyle(Notification.BigTextStyle().bigText(texte)).setContentIntent(ouvrir).setAutoCancel(true).build())
    }

    fun ceQuiPart(reglages: Reglages): String = listOfNotNull(reglages.appels.libelle.lowercase(), reglages.inconnus.libelle.lowercase(),
        if (reglages.conversationsActives) "conversations chiffrées comprises" else null).joinToString(", ")
}
