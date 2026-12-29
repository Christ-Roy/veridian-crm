package site.veridian.telephonie

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.SystemClock
import android.provider.CallLog
import android.provider.Settings
import site.veridian.telephonie.capture.DaemonClient
import site.veridian.telephonie.capture.Decisions
import site.veridian.telephonie.capture.Identite
import site.veridian.telephonie.capture.Lancement
import site.veridian.telephonie.capture.Lecture
import site.veridian.telephonie.capture.Recuperation
import site.veridian.telephonie.capture.Resultat
import site.veridian.telephonie.contrat.Contrat
import site.veridian.telephonie.contrat.Politique
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors
import kotlinx.coroutines.runBlocking

/**
 * L'enregistreur d'appels tourne-t-il ? Jamais d'échec silencieux : tant qu'il ne peut pas enregistrer, une
 * notification persistante le dit, effacée dès qu'il revient ; un appel décroché resté sans fichier est signalé.
 *
 * Notre seul enregistreur (capture/, lancé par adb) : on le lance s'il est mort, et on rapatrie ses fichiers (Recuperation).
 * Vérifié par la réponse de notre démon (PONG) et, après chaque appel décroché, par la présence du fichier. Le service
 * vérifie aussi toutes les minutes (surveillance) : un démon mort est relancé seul.
 */
class Enregistreur(private val ctx: Context, private val synchro: Synchro, private val handler: Handler) {
    private val reglages get() = synchro.reglages
    private val fil = Executors.newSingleThreadExecutor()
    @Volatile var etat: String = "non vérifié"; private set
    @Volatile var actif: Boolean? = null; private set
    @Volatile var depuis: Long = System.currentTimeMillis(); private set

    private var derniereMiseEnRoute = -DELAI_MISE_EN_ROUTE_MS

    /** Vérifie maintenant, puis aux délais donnés (ms), une fois chacun. */
    fun verifier(origine: String, vararg ensuite: Long) {
        fil.execute { verifierMaintenant(origine) }
        for (d in ensuite) handler.postDelayed({ fil.execute { verifierMaintenant("$origine +${d / 1000} s") } }, d)
    }

    /**
     * Trois états, jamais deux : ACTIF, INACTIF (absence PROUVÉE), NON VÉRIFIABLE (le port de JemRec ne répond ni ne
     * refuse : rien n'est conclu, nouvel essai au prochain événement). Seul INACTIF alerte.
     */
    private fun verifierMaintenant(origine: String) {
        val notreRepond = DaemonClient.ping() != null && !DaemonClient.autreInstallation(ctx)
        // Pas d'état « arrêté » posé avant la fin de la vérification : il faisait osciller l'alerte (14/12/2026).
        if (notreRepond) MoteurEtat.poserDemon(ctx, EtatDemon.VIVANT)
        verifierNotre(Choix(lancerNotre = true), notreRepond, origine)
    }

    private class Choix(val lancerNotre: Boolean)

    private fun verifierNotre(choisi: Choix, repondAvant: Boolean, origine: String) {
        var repond = repondAvant
        var raison = ""
        var refuse = false
        if (Decisions.doitRelancer(repondAvant) && !wifi()) {
            raison = "pas de Wi-Fi"
        } else if (Decisions.doitRelancer(repondAvant)) {
            val maintenant = System.currentTimeMillis()
            if (maintenant - derniereMiseEnRoute >= DELAI_MISE_EN_ROUTE_MS) {
                derniereMiseEnRoute = maintenant
                Journal.log("démon : lancement demandé ($origine)")
                // Rallumé avant l'essai : après un redémarrage, le premier essai échouait et le suivant attendait 90 s.
                refuse = !rallumerDebogageSansFil()
                val r = runBlocking { Lancement.demarrer(ctx) }
                Journal.log("démon : lancement ${r::class.simpleName}${if (r is Resultat.Ok) "" else " : " + (if (r is Resultat.Echec) r.raison else (r as Resultat.NonAbouti).raison)}")
                repond = r is Resultat.Ok
                if (!repond) raison = when (r) {
                    is Resultat.Ok -> ""
                    is Resultat.Echec -> r.raison
                    is Resultat.NonAbouti -> r.raison
                }
            } else {
                raison = "mise en route tentée il y a moins de 5 min"
            }
            if (!repond && wifi()) refuse = !rallumerDebogageSansFil(relancer = raison.isNotEmpty() && !raison.startsWith("mise en route"))
        } else if (repond) {
            // Notre démon a pu être mis en arrêt pendant un enregistrement par JemRec : il reprend.
            if (DaemonClient.mode(ctx, 1) !is Lecture.Ok) Journal.log("enregistrement : notre démon ne confirme pas son mode automatique")
        }
        // L'écran lit cet état : relancé, il dit actif tout de suite ; sans Wi-Fi, il dit d'attendre le Wi-Fi, pas de
        // refaire la mise en route (elle échouerait de même).
        val sansWifi = !repond && !wifi()
        MoteurEtat.poserDemon(ctx, when { repond -> EtatDemon.VIVANT; sansWifi -> EtatDemon.ATTEND_WIFI
            refuse -> EtatDemon.WIFI_A_AUTORISER; else -> EtatDemon.MORT })
        if (repond) {
            poser(true, "actif (notre démon, port ${Identite.PORT_DEMON})", origine)
        } else if (sansWifi) {
            poser(false, TEXTE_ATTEND_WIFI, origine)
        } else if (refuse) {
            poser(false, "ce Wi-Fi n'est pas marqué « Toujours autoriser » pour le débogage sans fil", origine)
        } else {
            poser(false, "notre démon ne répond pas${if (raison.isEmpty()) "" else " : $raison"}" +
                " ; refaites la mise en route", origine)
        }
    }

    /** Notre démon et JemRec redémarrent par le débogage sans fil ; Android le coupe à chaque perte du Wi-Fi.
     *  Faux si Android l'a refermé aussitôt : le réseau n'est pas marqué « Toujours autoriser sur ce réseau ». */
    private fun rallumerDebogageSansFil(relancer: Boolean = false): Boolean {
        fun allume() = Settings.Global.getInt(ctx.contentResolver, "adb_wifi_enabled", 0) == 1
        return try {
            // Activé dans les réglages mais plus annoncé par Android : seul un arrêt puis une remise en marche le ramène
            // (S10e, 29/12/2026). Seulement après un lancement raté : aucun enregistreur à nous ne tourne alors.
            if (relancer && allume()) {
                Settings.Global.putInt(ctx.contentResolver, "adb_wifi_enabled", 0)
                Thread.sleep(1_000)
            }
            if (!allume()) {
                Settings.Global.putInt(ctx.contentResolver, "adb_wifi_enabled", 1)
                Thread.sleep(ATTENTE_DEBOGAGE_MS)
                Journal.log("enregistrement : débogage sans fil ${if (allume()) "rallumé" else "refermé par Android, ce Wi-Fi n'est pas autorisé"}")
            }
            allume()
        } catch (e: SecurityException) {
            // Pas encore le droit de l'allumer : la mise en route n'a jamais abouti, c'est elle qu'il faut faire.
            Journal.log("enregistrement : débogage sans fil éteint, mise en route à faire")
            true
        }
    }

    private fun poser(vivant: Boolean?, texte: String, origine: String) {
        // Non vérifiable après une preuve : l'état prouvé reste affiché (et son alerte aussi), on ne conclut rien de neuf.
        if (vivant == null && actif != null) {
            if (texte != verification) { verification = texte; Journal.log("enregistrement : $texte ($origine), dernier état prouvé gardé") }
            return
        }
        verification = null
        val change = vivant != actif || texte != etat
        if (vivant != actif) depuis = System.currentTimeMillis()
        actif = vivant; etat = texte
        if (change) Journal.log("enregistrement : $texte ($origine)")
        // L'alerte « problèmes à régler » du service dit seule ce qui ne va pas : l'ancienne notification non balayable
        // faisait doublon (14/12/2026). Effacée si une version précédente l'a laissée.
        effacer(NOTIF_INACTIF)
    }

    /** Dernière vérification non aboutie depuis le dernier état prouvé (affichée, jamais une conclusion). */
    @Volatile private var verification: String? = null

    private fun wifi(): Boolean {
        val cm = ctx.getSystemService(android.net.ConnectivityManager::class.java)
        return cm.allNetworks.any { cm.getNetworkCapabilities(it)?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) == true }
    }

    // ------------------------------------------------------------ appels

    private var debutAppel = 0L

    /** Un appel est en cours, et notre démon l'enregistre : il n'est jamais coupé ni relancé pour cet appel. */
    @Volatile private var appelEnCours = false
    @Volatile private var appelNotre = false

    fun appelCommence() {
        debutAppel = System.currentTimeMillis()
        appelEnCours = true
        appelNotre = false
        verifier("appel commencé")
    }

    /** Fin d'appel : 150 s plus tard (l'enregistreur écrit son fichier à la fin, en quelques secondes), le fichier doit exister. */
    fun appelFini() {
        val depuisMs = (if (debutAppel > 0) debutAppel else System.currentTimeMillis()) - 120_000
        debutAppel = 0
        appelEnCours = false
        appelNotre = false
        handler.postDelayed({ fil.execute { controlerFichiers(depuisMs) } }, 150_000)
    }

    /** Un fichier vient d'être écrit (JemRec, ou notre dossier) : l'enregistreur tourne. */
    fun fichierEcrit() = fil.execute { if (actif != true) verifierMaintenant("fichier écrit") }

    private fun controlerFichiers(depuisMs: Long) {
        // Notre démon : ses fichiers sont rapatriés avant le contrôle, sinon un appel bien enregistré serait signalé.
        Recuperation.vider(ctx, reglages.dossierEnregistrements)
        val debuts = fichiers(reglages.dossierEnregistrements)
            .mapNotNull { Contrat.lireNomJemrec(it.nameWithoutExtension)?.first }.filter { it >= depuisMs - 600_000 }
        val manques = mutableListOf<String>()
        try {
            ctx.contentResolver.query(CallLog.Calls.CONTENT_URI, arrayOf(CallLog.Calls.DATE, CallLog.Calls.DURATION),
                "${CallLog.Calls.DATE} >= ?", arrayOf(depuisMs.toString()), "${CallLog.Calls.DATE} ASC")?.use { c ->
                while (c.moveToNext()) {
                    val debut = c.getLong(0); val duree = c.getLong(1)
                    if (Politique.nonEnregistre(debut, duree, debuts)) manques += "${HEURE.format(Instant.ofEpochMilli(debut).atZone(ZoneId.systemDefault()))} (${duree} s)"
                }
            }
        } catch (e: Exception) { Journal.erreur("enregistrement : contrôle après l'appel", e); return }
        if (manques.isEmpty()) return
        Journal.log("enregistrement : appel décroché sans fichier : ${manques.joinToString(", ")}")
        val nm = canal()
        nm.notify(NOTIF_MANQUE, Notification.Builder(ctx, CANAL).setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle("Appel non enregistré : ${manques.joinToString(", ")}")
            .setContentText("Aucun fichier d'enregistrement pour cet appel.")
            .setContentIntent(ouvrirJemrec()).setAutoCancel(true).build())
        verifierMaintenant("appel non enregistré")
    }

    private fun fichiers(dossier: File): List<File> = dossier.listFiles { f -> f.name.endsWith(".ogg") }?.toList() ?: emptyList()

    // ------------------------------------------------------------ notifications

    private fun canal(): NotificationManager {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CANAL, "Enregistrement des appels", NotificationManager.IMPORTANCE_DEFAULT))
        return nm
    }

    private fun ouvrirJemrec(): PendingIntent {
        return PendingIntent.getActivity(ctx, 3, Intent(ctx, AccueilActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
    }

    private fun effacer(id: Int) = ctx.getSystemService(NotificationManager::class.java).cancel(id)

    /** Une ligne pour l'écran et `etat`. */
    fun resume(): String = when (actif) {
        null -> etat
        else -> "${if (actif == true) "actif" else "INACTIF"} depuis ${DEPUIS.format(Instant.ofEpochMilli(depuis).atZone(ZoneId.systemDefault()))} : $etat" +
            (verification?.let { " (dernière vérification : $it)" } ?: "")
    }

    private fun dire(r: Lecture<*>): String = when (r) {
        is Lecture.Ok -> ""
        is Lecture.Echec -> r.raison
        is Lecture.NonAbouti -> r.raison
    }

    companion object {
        const val MOTIF = "com.jemcik.jemrec.shell.Main"
        const val CANAL = "enregistrement"
        const val NOTIF_INACTIF = 4
        const val NOTIF_MANQUE = 5
        /** Texte de l'état « arrêté faute de Wi-Fi », repris tel quel par la notification. */
        const val TEXTE_ATTEND_WIFI = "Connectez le téléphone à un Wi-Fi, même sans Internet (un partage de connexion suffit)"
        private const val PORT_JEMREC_DEFAUT = 28472
        /** Une tentative de mise en route automatique au plus toutes les cinq minutes (adb y consomme du temps). */
        private const val DELAI_MISE_EN_ROUTE_MS = 90_000L
        private const val ATTENTE_DEBOGAGE_MS = 3_000L
        private val HEURE = DateTimeFormatter.ofPattern("HH:mm")
        private val DEPUIS = DateTimeFormatter.ofPattern("dd/MM HH:mm:ss")
        @Volatile var instance: Enregistreur? = null
    }
}
