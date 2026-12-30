package site.veridian.telephonie.capture

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import site.veridian.telephonie.Journal

/**
 * Rallume le débogage sans fil, que l'app perd à chaque redémarrage et à chaque coupure du Wi-Fi.
 *
 * Sur un réseau jamais marqué « Toujours autoriser », Android le referme aussitôt et pose sa question à l'écran. La reposer à
 * chaque essai la faisait surgir toutes les 30 à 90 s (S10e, 29/12/2026) : après un refus, l'app se tait [Decisions.SILENCE_MS],
 * sauf si le Wi-Fi change ([oublierRefus]). Android 11 et 12 oublient « Toujours autoriser » à chaque redémarrage (leur fichier
 * d'autorisations ne se relit pas : « Expected keyStore, but got tag=adbKey ») : la question revient alors une fois. La personne peut toujours l'allumer elle-même : l'app le voit et repart.
 */
object DebogageSansFil {
    enum class Etat { ALLUME, REFUSE, SANS_DROIT }

    private const val REGLAGE = "adb_wifi_enabled"
    private const val LIGNE = ":settings:fragment_args_key"
    private const val ATTENTE_MS = 3_000L
    private var refuseLe = 0L

    /** Les options de développement, ouvertes sur la ligne « Débogage sans fil » quand le téléphone sait le faire. */
    fun ecran(): Intent = Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        .putExtra(LIGNE, "toggle_adb_wireless")
        .putExtra(":settings:show_fragment_args", Bundle().apply { putString(LIGNE, "toggle_adb_wireless") })

    fun allume(ctx: Context): Boolean = Settings.Global.getInt(ctx.contentResolver, REGLAGE, 0) == 1

    @Synchronized
    fun oublierRefus() { refuseLe = 0L }

    /**
     * [relancer] : l'éteint d'abord s'il est allumé. Android peut le dire activé sans plus l'annoncer (S10e, 29/12/2026).
     * Seulement après un lancement raté : aucun enregistreur à nous ne tourne alors.
     */
    @Synchronized
    fun rallumer(ctx: Context, relancer: Boolean = false): Etat {
        if (allume(ctx) && !relancer) { refuseLe = 0L; return Etat.ALLUME }
        if (!allume(ctx) && !Decisions.peutReposerLaQuestion(refuseLe, System.currentTimeMillis())) return Etat.REFUSE
        return try {
            if (allume(ctx)) { Settings.Global.putInt(ctx.contentResolver, REGLAGE, 0); Thread.sleep(1_000) }
            Settings.Global.putInt(ctx.contentResolver, REGLAGE, 1)
            Thread.sleep(ATTENTE_MS)
            if (allume(ctx)) {
                refuseLe = 0L
                Journal.log("débogage sans fil rallumé")
                Etat.ALLUME
            } else {
                refuseLe = System.currentTimeMillis()
                Journal.log("débogage sans fil refermé par Android : ce Wi-Fi n'est pas autorisé, la question est à l'écran")
                Etat.REFUSE
            }
        } catch (e: SecurityException) {
            Etat.SANS_DROIT
        }
    }
}
