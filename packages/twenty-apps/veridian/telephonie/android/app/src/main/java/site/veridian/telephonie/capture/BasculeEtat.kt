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
    fun marquerAppelIntegre(ctx: Context, debut: Long) {
        val actuels = appelsIntegre(ctx).takeLast(19) + debut
        prefs(ctx).edit().putString("appels_integre", actuels.joinToString(",")).commit()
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
