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

    /** La notification reste après l'arrêt du service : elle porte le résultat. */
    private fun finir(texte: String, saisie: Boolean, startId: Int) {
        stopForeground(STOP_FOREGROUND_DETACH)
        SaisieCodeNotification.afficher(applicationContext, texte, saisie)
        stopSelf(startId)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Dû à Android à chaque démarrage : sans cet appel, l'app plantait juste après l'association (S10e, 29/12/2026).
        startForeground(SaisieCodeNotification.ID, SaisieCodeNotification.construire(this, "Association en cours…", saisie = false))
        val code = intent?.let { RemoteInput.getResultsFromIntent(it) }
            ?.getCharSequence(SaisieCodeNotification.CLE)?.toString()?.trim().orEmpty()
        if (code.isEmpty()) {
            finir("Ouvrez « Associer l'appareil avec un code d'association », puis tapez le code ici.", saisie = true, startId)
            return START_NOT_STICKY
        }
        if (!Decisions.codeValide(code)) {
            finir("Le code tient en 6 chiffres. Ouvrez le volet et réessayez.", saisie = true, startId)
            return START_NOT_STICKY
        }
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
            finir(texte, saisie = false, startId)
        }.start()
        return START_NOT_STICKY
    }
}
