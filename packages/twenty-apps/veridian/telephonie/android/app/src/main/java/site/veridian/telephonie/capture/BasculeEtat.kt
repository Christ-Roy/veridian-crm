package site.veridian.telephonie.capture

import android.content.Context
import site.veridian.telephonie.Journal

/** Le mode de bascule, gardé dans les préférences privées de l'app (lu à chaque vérification de l'enregistreur). */
object BasculeEtat {
    private const val PREFS = "bascule"
    private const val CLE_MODE = "mode"
    private const val CLE_DEPUIS = "depuis"

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun poser(ctx: Context, mode: String, maintenant: Long = System.currentTimeMillis()) {
        prefs(ctx).edit().putString(CLE_MODE, mode).putLong(CLE_DEPUIS, maintenant).commit()
    }

    fun modeMaintenant(ctx: Context, maintenant: Long = System.currentTimeMillis()): String {
        val p = prefs(ctx)
        return Bascule.modeEnVigueur(p.getString(CLE_MODE, Bascule.AUTO) ?: Bascule.AUTO, p.getLong(CLE_DEPUIS, 0L), maintenant)
    }

    /** Les débuts des appels passés en intégré (les 20 derniers), pour que la retenue ignore le fichier de JemRec. */
    /** À chaque état d'appel non repos (sonnerie, décroché) : le mode en vigueur à cet instant est figé sur l'appel. */
    fun marquer(ctx: Context, instant: Long = System.currentTimeMillis()) {
        val avant = appelsIntegre(ctx)
        val apres = Bascule.marquerSiIntegre(avant, modeMaintenant(ctx, instant), instant)
        if (apres != avant) prefs(ctx).edit().putString("appels_integre", apres.joinToString(",")).commit()
    }

    fun appelsIntegre(ctx: Context): List<Long> =
        (prefs(ctx).getString("appels_integre", "") ?: "").split(',').mapNotNull { it.toLongOrNull() }

    /** Fin d'appel : le mode repasse en automatique (seulement s'il était « intégré »). */
    fun apresAppel(ctx: Context) {
        if (prefs(ctx).getString(CLE_MODE, Bascule.AUTO) == Bascule.INTEGRE) {
            poser(ctx, Bascule.apresAppel())
            Journal.log("bascule : appel terminé, enregistreur revenu en automatique")
        }
    }
}
