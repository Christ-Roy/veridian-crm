package site.veridian.telephonie.capture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.runBlocking
import site.veridian.telephonie.Journal

/**
 * Pose de la bascule par le shell : `adb shell am broadcast -a site.veridian.telephonie.ENREGISTREUR -e mode integre|auto`.
 * Le récepteur est exporté avec la permission DUMP : seul le shell (et root) peut l'envoyer.
 */
class BasculeRecepteur : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val valeur = Bascule.valider(intent.getStringExtra("mode"))
        if (valeur == null) {
            Journal.log("bascule : valeur refusée (attendu integre ou auto)")
            return
        }
        BasculeEtat.poser(ctx, valeur)
        Journal.log("bascule : enregistreur posé en $valeur")
        // Lancement de notre démon à la demande du shell : `-e demarrer 1`, par la connexion adb de l'app.
        if (intent.getStringExtra("demarrer") == "1") {
            val attente = goAsync()
            Thread {
                try {
                    val r = runBlocking { Lancement.demarrer(ctx.applicationContext) }
                    Journal.log("démon : lancement demandé par le shell, ${r::class.simpleName}")
                } finally { attente.finish() }
            }.start()
        }
    }
}
