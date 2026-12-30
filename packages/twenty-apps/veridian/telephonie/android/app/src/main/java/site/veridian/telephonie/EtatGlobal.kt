package site.veridian.telephonie

import android.content.Context
import android.os.PowerManager
import android.content.pm.PackageManager
import site.veridian.telephonie.contrat.Installation

/**
 * L'état unique de l'app : ce qui fonctionne, ce qui ne fonctionne pas, et le bouton qui répare chaque chose.
 * Calculé par [calculer] (pur, testé sur le JVM) à partir de [Entrees], lues par [lire] sur le téléphone.
 */
data class EtatGlobal(
    val problemes: List<Probleme>,
    val dernierEnvoiMs: Long?,
    val demon: EtatDemon,
    val crm: EtatCrm,
) {
    /** Le libellé de la carte d'enregistrement : le même texte que la décision, jamais un autre. */
    val enregistrement: String get() = when (demon) {
        EtatDemon.VIVANT -> EtatGlobalCalcul.LIBELLE_ACTIF
        EtatDemon.MORT -> "Arrêté"
        EtatDemon.INCONNU -> EtatGlobalCalcul.LIBELLE_NON_VERIFIE
        EtatDemon.ATTEND_WIFI -> EtatGlobalCalcul.LIBELLE_ATTEND_WIFI
        EtatDemon.WIFI_A_AUTORISER -> EtatGlobalCalcul.LIBELLE_WIFI_A_AUTORISER
        EtatDemon.NON_ACTIVE -> EtatGlobalCalcul.LIBELLE_NON_ACTIVE
    }

    val toutFonctionne: Boolean get() = problemes.isEmpty()
}

data class Probleme(val titre: String, val reparation: Reparation)

/** L'action qui répare, avec son libellé pour le bouton. L'interface l'exécute sans le connaître. */
enum class Reparation(val libelle: String) {
    AUTORISATIONS("Accorder les autorisations"),
    DEMON("Relancer l'enregistrement"),
    CRM("Se reconnecter à Twenty"),
    BATTERIE("Ne pas endormir l'app"),
    WIFI("Ouvrir le Wi-Fi"),
    DEBOGAGE("Autoriser ce Wi-Fi"),
    ENVOI("Commencer l'envoi"),
}

/** ATTEND_WIFI : arrêté et impossible à relancer avant le Wi-Fi (après un redémarrage, Android ne rouvre le
 *  débogage sans fil qu'en Wi-Fi) ; refaire la mise en route n'y change rien, le retour du Wi-Fi le relance seul.
 *  WIFI_A_AUTORISER : en Wi-Fi, mais Android referme aussitôt le débogage sans fil sur un réseau jamais marqué « Toujours
 *  autoriser sur ce réseau » (S10e, 29/12/2026).
 *  NON_ACTIVE : jamais mis en route ici. L'enregistrement est facultatif, ce n'est pas un problème à régler. */
enum class EtatDemon { VIVANT, MORT, INCONNU, ATTEND_WIFI, WIFI_A_AUTORISER, NON_ACTIVE }

enum class EtatCrm { CONNECTE, NON_CONFIGURE, RECONNEXION, INJOIGNABLE }

data class Entrees(
    val permissions: Boolean,
    val batterie: Boolean,
    val demon: EtatDemon,
    val crmConfigure: Boolean,
    val reconnexion: Boolean,
    val crmPret: Boolean,
    val dernierEnvoiMs: Long?,
    val envoi: Boolean = true,
)

object EtatGlobalCalcul {
    fun calculer(e: Entrees): EtatGlobal {
        val crm = when {
            !e.crmConfigure -> EtatCrm.NON_CONFIGURE
            e.reconnexion -> EtatCrm.RECONNEXION
            !e.crmPret -> EtatCrm.INJOIGNABLE
            else -> EtatCrm.CONNECTE
        }
        val problemes = buildList {
            if (!e.permissions) add(Probleme("Autorisations du téléphone manquantes : les appels ne sont plus vus", Reparation.AUTORISATIONS))
            if (!e.batterie) add(Probleme("Android peut endormir l'app : les appels risquent de ne plus partir", Reparation.BATTERIE))
            when (e.demon) {
                EtatDemon.MORT -> add(Probleme("L'enregistrement des appels est arrêté", Reparation.DEMON))
                EtatDemon.INCONNU -> add(Probleme("L'enregistrement des appels n'est pas encore confirmé", Reparation.DEMON))
                EtatDemon.ATTEND_WIFI -> add(Probleme("L'enregistrement des appels s'est arrêté au redémarrage du téléphone. " +
                    "Il repart seul dès que le téléphone est en Wi-Fi, même sans Internet : un partage de connexion suffit", Reparation.WIFI))
                EtatDemon.WIFI_A_AUTORISER -> add(Probleme("L'enregistrement des appels est arrêté : Android attend votre accord pour ce Wi-Fi. " +
                    "Activez « Débogage sans fil », cochez « Toujours autoriser sur ce réseau », puis touchez « Autoriser ». Il repart seul ensuite. " +
                    "Sous Android 12, la question revient après chaque redémarrage du téléphone", Reparation.DEBOGAGE))
                EtatDemon.VIVANT, EtatDemon.NON_ACTIVE -> Unit
            }
            when (crm) {
                EtatCrm.NON_CONFIGURE -> add(Probleme("Pas encore relié à votre CRM", Reparation.CRM))
                EtatCrm.RECONNEXION -> add(Probleme("Reconnexion à votre CRM nécessaire", Reparation.CRM))
                EtatCrm.INJOIGNABLE -> add(Probleme("Votre CRM ne répond pas", Reparation.CRM))
                EtatCrm.CONNECTE -> Unit
            }
        }
        return EtatGlobal(problemes + listOfNotNull(
            // Vu le 29/12/2026 sur un téléphone neuf : l'accueil disait « Tout fonctionne » alors que rien ne partait.
            Probleme("Rien ne part au CRM : l'envoi n'est pas activé", Reparation.ENVOI).takeIf { e.crmConfigure && !e.envoi }), e.dernierEnvoiMs, e.demon, crm)
    }

    const val LIBELLE_ACTIF = "Actif ✓"
    const val LIBELLE_NON_VERIFIE = "Pas encore vérifié"
    const val LIBELLE_ATTEND_WIFI = "Arrêté, repart en Wi-Fi"
    const val LIBELLE_WIFI_A_AUTORISER = "Arrêté, Wi-Fi à autoriser"
    const val LIBELLE_NON_ACTIVE = "Pas activé (facultatif) : Réglages, mise en route pas à pas"

    /** Autorisations qui font marcher l'envoi (et l'enregistrement). */
    val PERMISSIONS = Edition.permissions
}

/** Ce que le moteur écrit au fil de l'eau (envois, surveillance du démon) et relit ici. */
object MoteurEtat {
    private const val PREFS = "moteur"
    private const val CLE_ENVOI = "dernier_envoi_ms"
    private const val CLE_DEMON = "demon"

    fun noterEnvoi(ctx: Context, instant: Long = System.currentTimeMillis()) {
        prefs(ctx).edit().putLong(CLE_ENVOI, instant).apply()
    }

    fun dernierEnvoi(ctx: Context): Long? = prefs(ctx).getLong(CLE_ENVOI, 0L).takeIf { it > 0 }

    fun demon(ctx: Context): EtatDemon =
        runCatching { EtatDemon.valueOf(prefs(ctx).getString(CLE_DEMON, EtatDemon.INCONNU.name)!!) }.getOrDefault(EtatDemon.INCONNU)

    fun poserDemon(ctx: Context, etat: EtatDemon) {
        prefs(ctx).edit().putString(CLE_DEMON, etat.name).apply()
    }

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}

/** Lecture de l'état sur le téléphone. Appelé hors du fil principal. */
fun lireEtatGlobal(ctx: Context): EtatGlobal {
    val reglages = Reglages(ctx)
    val pm = ctx.getSystemService(PowerManager::class.java)
    val permissions = EtatGlobalCalcul.PERMISSIONS.all { ctx.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
    val crmPret = runCatching { Synchro.de(ctx).preparation.etat == Installation.Etat.PRET }.getOrDefault(false)
    return EtatGlobalCalcul.calculer(Entrees(
        permissions = permissions,
        batterie = pm.isIgnoringBatteryOptimizations(ctx.packageName),
        demon = MoteurEtat.demon(ctx),
        crmConfigure = reglages.configure,
        reconnexion = reglages.reconnexion != null,
        crmPret = crmPret,
        dernierEnvoiMs = MoteurEtat.dernierEnvoi(ctx),
        envoi = !reglages.miroir,
    ))
}

private val HEURE_ENVOI: java.time.format.DateTimeFormatter = java.time.format.DateTimeFormatter.ofPattern("HH 'h' mm")

/** Le titre de la notification permanente. */
fun EtatGlobal.titre(): String =
    if (toutFonctionne) "Téléphonie CRM : tout fonctionne" else "Téléphonie CRM : ${problemes.size} chose(s) à régler"

/** Le détail de la notification : ce qui casse, puis le dernier appel envoyé. */
fun EtatGlobal.resume(): String {
    val envoi = dernierEnvoiMs?.let {
        "dernier appel envoyé à " + HEURE_ENVOI.format(java.time.Instant.ofEpochMilli(it).atZone(java.time.ZoneId.systemDefault()))
    } ?: "aucun appel envoyé encore"
    return (problemes.firstOrNull()?.let { "${it.titre} · " } ?: "") + envoi
}
