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
import site.veridian.telephonie.capture.Bascule
import site.veridian.telephonie.capture.BasculeEtat
import site.veridian.telephonie.capture.Choix
import site.veridian.telephonie.capture.Coexistence
import site.veridian.telephonie.capture.DaemonClient
import site.veridian.telephonie.capture.Identite
import site.veridian.telephonie.capture.Lancement
import site.veridian.telephonie.capture.Lecture
import site.veridian.telephonie.capture.Qui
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
 * Deux enregistreurs possibles, jamais deux à la fois (capture/Coexistence.kt) :
 *  - JemRec, s'il est installé et enregistre (son démon répond sur son port, ou son processus est vu par le shell) ;
 *    notre démon passe alors en mode arrêté ;
 *  - notre démon (capture/, lancé par adb), sinon : on le lance, et on rapatrie ses fichiers (Recuperation).
 *
 * Vérifié par la vérité : le port de JemRec, le processus vu par le shell, la réponse de notre démon (PONG), et, après
 * chaque appel décroché, la présence du fichier. Aucune minuterie : des vérifications ponctuelles à des événements
 * (démarrage du service, Wi-Fi revenu, début et fin d'appel, fichier écrit).
 */
class Enregistreur(private val ctx: Context, private val synchro: Synchro, private val handler: Handler) {
    private val reglages get() = synchro.reglages
    private val fil = Executors.newSingleThreadExecutor()
    @Volatile var etat: String = "non vérifié"; private set
    @Volatile var actif: Boolean? = null; private set
    @Volatile var depuis: Long = System.currentTimeMillis(); private set

    /** Qui enregistre en ce moment, selon la dernière vérification ; null avant la première. */
    @Volatile var choix: Qui? = null; private set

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
        val installe = reglages.jemrecPresent
        val port = synchro.base.lire("jemrec.port")?.toIntOrNull() ?: PORT_JEMREC_DEFAUT
        // Bascule « intégré » : la décision ne dépend pas du port de JemRec (une sonde incertaine ne doit pas bloquer l'appel).
        val integre = BasculeEtat.modeMaintenant(ctx) == Bascule.INTEGRE
        if (integre) Journal.log("bascule : intégré, JemRec ignoré ($origine)")
        // Le port de JemRec : une connexion acceptée ou refusée, sans rien envoyer à son démon.
        val parPort: Boolean? = if (integre) false else if (installe) sondePort(port) else false
        if (!Bascule.controlePossible(integre, parPort)) {
            poser(null, "NON VÉRIFIABLE : le port de JemRec ($port) ne répond ni ne refuse ; nouvel essai au prochain événement", origine)
            return
        }
        // Le processus de JemRec, par le shell : seulement quand JemRec est l'enregistreur (surveillance de la coexistence).
        val parShell: Boolean? = if (installe && choix == Qui.JEMREC) lireShell() else null
        val notreRepond = DaemonClient.ping() != null
        val choisi = Bascule.decider(integre, installe, parPort == true, notreRepond, parShell == true, appelNotre)
        choix = choisi.qui
        when (choisi.qui) {
            Qui.JEMREC -> verifierJemrec(parShell, port, origine, choisi)
            Qui.NOTRE -> verifierNotre(choisi, notreRepond, origine)
        }
    }

    private fun verifierJemrec(parShell: Boolean?, port: Int, origine: String, choisi: Choix) {
        var coupe = false
        if (choisi.couperNotre) {
            // JemRec enregistre : notre démon passe en mode arrêté (il reste lancé, il ne prend plus l'appel).
            coupe = when (val r = DaemonClient.mode(ctx, 0)) {
                is Lecture.Ok -> true
                is Lecture.Echec, is Lecture.NonAbouti -> false.also { Journal.log("enregistrement : notre démon non mis en arrêt (${dire(r)})") }
            }
        }
        val detail = if (parShell == true) "processus de JemRec vu par le shell" else "JemRec répond sur son port $port"
        val fin = if (choisi.couperNotre && !coupe) " ; notre démon n'a pas pu être mis en arrêt, deux enregistrements possibles" else ""
        poser(true, "JemRec enregistre : l'enregistrement se fait par JemRec ($detail)$fin", origine)
    }

    private fun verifierNotre(choisi: Choix, repondAvant: Boolean, origine: String) {
        var repond = repondAvant
        var raison = ""
        if (choisi.lancerNotre) {
            val maintenant = System.currentTimeMillis()
            if (maintenant - derniereMiseEnRoute >= DELAI_MISE_EN_ROUTE_MS) {
                derniereMiseEnRoute = maintenant
                Journal.log("démon : lancement demandé ($origine)")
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
            if (!repond && wifi()) rallumerDebogageSansFil()
        } else if (repond) {
            // Notre démon a pu être mis en arrêt pendant un enregistrement par JemRec : il reprend.
            if (DaemonClient.mode(ctx, 1) !is Lecture.Ok) Journal.log("enregistrement : notre démon ne confirme pas son mode automatique")
        }
        // Un appel commencé avec notre démon en marche reste le nôtre jusqu'à sa fin (Coexistence).
        if (repond && appelEnCours) appelNotre = true
        if (repond) {
            poser(true, "actif (notre démon, port ${Identite.PORT_DEMON})", origine)
        } else {
            poser(false, "notre démon ne répond pas${if (raison.isEmpty()) "" else " : $raison"}" +
                " ; refaites la mise en route", origine)
        }
    }

    /** Vrai : le port répond. Faux : le port refuse (rien n'y écoute). Null : ni l'un ni l'autre, rien de prouvé. */
    private fun sondePort(port: Int): Boolean? = try {
        java.net.Socket().use { it.connect(java.net.InetSocketAddress("127.0.0.1", port), 1000) }
        true
    } catch (_: java.net.ConnectException) { false } catch (_: Exception) { null }

    /** Vrai/faux sur une liste de processus prouvée complète, null sinon (jamais une sortie vide prise pour une absence). */
    private fun lireShell(): Boolean? = try {
        val sortie = synchro.adb.texte(Politique.COMMANDE_PROCESSUS, 20_000)
        Politique.processus(sortie, MOTIF)?.also { present ->
            if (present) Politique.portDe(sortie, MOTIF)?.let { synchro.base.ecrire("jemrec.port", it.toString()) }
        }
    } catch (_: Exception) { null }

    /** Notre démon et JemRec redémarrent par le débogage sans fil ; Android le coupe à chaque perte du Wi-Fi. */
    private fun rallumerDebogageSansFil() {
        try {
            if (Settings.Global.getInt(ctx.contentResolver, "adb_wifi_enabled", 0) != 1) {
                Settings.Global.putInt(ctx.contentResolver, "adb_wifi_enabled", 1)
                Journal.log("enregistrement : débogage sans fil rallumé")
            }
        } catch (e: SecurityException) { Journal.erreur("enregistrement : WRITE_SECURE_SETTINGS manquant", e) }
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
        // Juste après le démarrage, le démon et JemRec mettent une minute à revenir : pas d'alerte pendant 2 minutes,
        // sauf si un appel commence. Alerte seulement sur une absence prouvée.
        val jeune = SystemClock.elapsedRealtime() < 120_000 && !origine.startsWith("appel")
        if (vivant == false && !jeune) notifierInactif(texte) else if (vivant == true) effacer(NOTIF_INACTIF)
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
        if (BasculeEtat.modeMaintenant(ctx) == Bascule.INTEGRE) BasculeEtat.marquerAppelIntegre(ctx, debutAppel)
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
        // Bascule « intégré » : valable pour un appel, puis retour en automatique.
        BasculeEtat.apresAppel(ctx)
        // Rien n'a encore été décidé : pas de contrôle à faire.
        if (choix == null) return
        handler.postDelayed({ fil.execute { controlerFichiers(depuisMs) } }, 150_000)
    }

    /** Un fichier vient d'être écrit (JemRec, ou notre dossier) : l'enregistreur tourne. */
    fun fichierEcrit() = fil.execute { if (actif != true) verifierMaintenant("fichier écrit") }

    private fun controlerFichiers(depuisMs: Long) {
        // Notre démon : ses fichiers sont rapatriés avant le contrôle, sinon un appel bien enregistré serait signalé.
        if (choix == Qui.NOTRE) Recuperation.vider(ctx, reglages.dossierEnregistrements)
        val debuts = (fichiers(reglages.jemrec) + fichiers(reglages.dossierEnregistrements))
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
        val i = ctx.packageManager.getLaunchIntentForPackage(JEMREC) ?: Intent(ctx, AccueilActivity::class.java)
        return PendingIntent.getActivity(ctx, 3, i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
    }

    private var notifie: String? = null

    private fun notifierInactif(texte: String) {
        if (notifie == texte) return
        notifie = texte
        // Notre démon : l'alerte dit quoi faire (refaire la mise en route, dans Réglages). JemRec : on l'ouvre.
        val titre = if (choix == Qui.NOTRE) "Enregistrement des appels inactif : refaire la mise en route"
        else "Enregistrement des appels inactif"
        val contenu = if (choix == Qui.NOTRE) "Ouvrez l'app et refaites la mise en route." else "Touchez pour ouvrir JemRec."
        canal().notify(NOTIF_INACTIF, Notification.Builder(ctx, CANAL).setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle(titre)
            .setContentText(texte).setStyle(Notification.BigTextStyle().bigText("$texte\n$contenu"))
            .setContentIntent(ouvrirJemrec()).setOngoing(true).setOnlyAlertOnce(true).build())
    }

    private fun effacer(id: Int) {
        // Toujours annulée : une alerte posée par un processus précédent (mise à jour, plantage) n'est pas dans `notifie`.
        if (id == NOTIF_INACTIF) notifie = null
        ctx.getSystemService(NotificationManager::class.java).cancel(id)
    }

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
        const val JEMREC = "com.jemcik.jemrec"
        const val MOTIF = "com.jemcik.jemrec.shell.Main"
        const val CANAL = "enregistrement"
        const val NOTIF_INACTIF = 4
        const val NOTIF_MANQUE = 5
        private const val PORT_JEMREC_DEFAUT = 28472
        /** Une tentative de mise en route automatique au plus toutes les cinq minutes (adb y consomme du temps). */
        private const val DELAI_MISE_EN_ROUTE_MS = 5 * 60_000L
        private val HEURE = DateTimeFormatter.ofPattern("HH:mm")
        private val DEPUIS = DateTimeFormatter.ofPattern("dd/MM HH:mm:ss")
        @Volatile var instance: Enregistreur? = null
    }
}
