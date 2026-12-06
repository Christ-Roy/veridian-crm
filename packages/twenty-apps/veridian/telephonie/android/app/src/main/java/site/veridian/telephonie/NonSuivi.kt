package site.veridian.telephonie

import android.content.Context
import site.veridian.telephonie.contrat.Contrat
import java.io.File

/**
 * « Ne pas suivre » : des contacts ou des numéros dont rien ne part au CRM (appels, SMS, MMS, messages vocaux,
 * transcriptions) et dont aucun enregistrement n'est gardé. Le filtre s'applique avant la file d'envoi.
 * Un numéro est comparé en E.164 (Contrat.normaliserNumero) : « 06 12 34 56 78 » et « +33 6 12 34 56 78 » sont le même.
 */
object NonSuivi {
    private const val PREFS = "non_suivi"
    private const val CLE = "numeros"

    /** Forme comparable d'un numéro ; null pour un numéro qu'on ne peut pas identifier (code court, masqué, nom). */
    fun cle(brut: Any?): String? = Contrat.normaliserNumero(brut)

    /** Vrai si [numero] fait partie de [exclus] (comparé en E.164). */
    fun exclu(numero: Any?, exclus: Set<String>): Boolean = cle(numero)?.let { it in exclus } ?: false

    fun liste(ctx: Context): Set<String> =
        (ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet(CLE, emptySet()) ?: emptySet()).toSet()

    fun ajouter(ctx: Context, brut: String): Boolean {
        val c = cle(brut) ?: return false
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        p.edit().putStringSet(CLE, liste(ctx) + c).apply()
        return true
    }

    fun retirer(ctx: Context, c: String) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putStringSet(CLE, liste(ctx) - c).apply()
    }

    /**
     * Un appel exclu : ses enregistrements gardés par notre démon sont effacés (jamais ceux de JemRec, qui ne sont pas à nous).
     * Rattachement par l'heure de début, à 2 minutes près.
     */
    fun effacerEnregistrements(dossier: File, debutMs: Long) {
        dossier.listFiles { f -> f.name.endsWith(".ogg") }?.forEach { f ->
            val debut = Contrat.lireNomJemrec(f.nameWithoutExtension)?.first ?: return@forEach
            if (kotlin.math.abs(debut - debutMs) <= 120_000L) f.delete()
        }
    }
}
