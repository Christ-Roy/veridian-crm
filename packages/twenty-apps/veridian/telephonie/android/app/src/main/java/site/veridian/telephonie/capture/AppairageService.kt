package site.veridian.telephonie.capture

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.app.RemoteInput
import kotlinx.coroutines.runBlocking
import site.veridian.telephonie.Journal

/**
 * Reçoit le code tapé dans le volet ([SaisieCodeNotification]) et fait l'association, puis la connexion et le démarrage
 * du démon. Premier plan pendant l'opération, avec sa notification ; se termine tout seul.
 */
class AppairageService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val code = intent?.let { RemoteInput.getResultsFromIntent(it) }
            ?.getCharSequence(SaisieCodeNotification.CLE)?.toString()?.trim().orEmpty()
        if (code.isEmpty()) {
            SaisieCodeNotification.afficher(this, "Ouvrez « Associer l'appareil avec un code », puis tapez le code ici.")
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (!Decisions.codeValide(code)) {
            SaisieCodeNotification.afficher(this, "Le code tient en 6 chiffres. Ouvrez le volet et réessayez.")
            stopSelf(startId)
            return START_NOT_STICKY
        }
        SaisieCodeNotification.afficher(this, "Association en cours…", saisie = false)
        Thread {
            val ctx: Context = applicationContext
            val port = runBlocking { Appairage.trouverPort(ctx, Appairage.TYPE_APPAIRAGE, 4_000) }
                ?: Identite.portManuel(ctx)
            val resultat = if (port == null) Resultat.NonAbouti("Port d'association introuvable : le dialogue doit rester ouvert.")
            else runBlocking {
                when (val a = Appairage.appairer(ctx, Appairage.HOTE, port, code)) {
                    is Resultat.Ok -> Appairage.connecter(ctx).let { c -> if (c is Resultat.Ok) Lancement.demarrer(ctx) else c }
                    else -> a
                }
            }
            val texte = when (resultat) {
                is Resultat.Ok -> "Enregistrement prêt. Vous pouvez fermer ce volet."
                is Resultat.Echec -> "Échec : ${resultat.raison}"
                is Resultat.NonAbouti -> "Pas encore : ${resultat.raison}"
            }
            Journal.log("association par notification : ${resultat::class.simpleName}")
            SaisieCodeNotification.afficher(ctx, texte, saisie = false)
            stopSelf(startId)
        }.start()
        return START_NOT_STICKY
    }
}
