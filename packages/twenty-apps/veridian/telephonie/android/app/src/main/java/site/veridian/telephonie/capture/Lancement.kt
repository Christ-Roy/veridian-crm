package site.veridian.telephonie.capture

import android.content.Context
import site.veridian.telephonie.Adb
import site.veridian.telephonie.Reglages
import site.veridian.telephonie.Synchro
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import site.veridian.telephonie.Journal
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Lance le démon de capture (notre copie du démon JemRec, Apache-2.0) sur le téléphone, par le shell adb de l'app.
 *
 * Le démon survit à la déconnexion adb : adb ne sert qu'à l'amorcer (docs/ARCHITECTURE.md de JemRec,
 * « ADB is a bootstrap, not a transport »). Son mode passe par l'environnement ; son jeton n'est jamais dans la
 * ligne de commande ni sur l'entrée standard : il est déposé dans un fichier 0600 par le service sync: d'adb, lu puis
 * effacé par la commande avant le démon (voir [demarrage]).
 */
object Lancement {
    /** Le jar du démon, rangé dans les assets par capture/construire.sh (non versionné). */
    private const val JAR_ASSET = "jemrec-capture.jar"
    private const val JAR_APPAREIL = "/data/local/tmp/telephonie-capture.jar"
    private const val SORTIE = "/data/local/tmp/telephonie-capture.out"
    internal const val FICHIER_JETON = "/data/local/tmp/telephonie-jeton"
    internal const val CLASSE = "com.jemcik.jemrec.shell.Main"
    internal const val SIGNAL_LANCE = "lance"
    internal const val ATTENTE_DEMARRAGE_S = 10

    private const val PREFS = "lancement"
    private const val CLE_EMPREINTE = "empreinte_lancee"
    private const val CLE_DERNIER = "dernier"

    /** Attente de la réponse PONG après le lancement : 20 × 500 ms. */
    private const val TENTATIVES_PONG = 20

    /**
     * Met le démon en marche, ou ne fait rien s'il tourne déjà avec le bon jar.
     * Rend [Resultat.Ok] seulement après un PONG du démon ; le reste est un [Resultat.Echec] ou [Resultat.NonAbouti].
     */
    suspend fun demarrer(ctx: Context): Resultat = withContext(Dispatchers.IO) { unSeul.withLock {
        val resultat = try {
            essayer(ctx)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Jamais d'exception qui remonte à l'écran : une mise en route interrompue est un « non abouti », à refaire.
            Resultat.NonAbouti("adb ne répond pas (${e.message ?: e.javaClass.simpleName}). Réessayez.")
        }
        enregistrer(ctx, resultat)
        resultat
    } }

    /** Le guide et la surveillance peuvent lancer en même temps : le second attend, puis trouve le démon en marche. */
    private val unSeul = Mutex()

    /** Une phrase pour l'accueil : l'état de la dernière mise en route. */
    fun resume(ctx: Context): String =
        prefs(ctx).getString(CLE_DERNIER, null) ?: "Enregistrement des appels : pas encore mis en route."

    /** L'enregistrement a-t-il déjà été activé sur ce téléphone ? Tant que non, rien ne le lance, ne l'attend ni ne s'en plaint. */
    fun dejaActive(ctx: Context): Boolean =
        prefs(ctx).getString(CLE_EMPREINTE, null) != null || shellDejaAccorde(ctx) ||
            Reglages(ctx).dossierEnregistrements.listFiles { f -> f.name.endsWith(".ogg") }?.isNotEmpty() == true

    /** Le démon répond-il ? La ligne PONG brute, sans jeton (DaemonClient.ping). Null si rien ne répond. */
    fun sonde(): String? = DaemonClient.ping()?.brut

    private suspend fun essayer(ctx: Context): Resultat {
        // Le shell de l'association de l'app (libadb) d'abord ; sinon la connexion adb déjà acceptée de la messagerie
        // (Adb.kt, le Pixel la garde) : le démon se lance par elle, sans nouvel appairage.
        val libadb = Appairage.estConnecte() || Appairage.connecter(ctx) is Resultat.Ok
        val messagerie = Synchro.de(ctx).adb
        if (!libadb && !(shellDejaAccorde(ctx) && connexionMessagerie(messagerie))) {
            Journal.log("démon : pas de connexion adb (association de l'app absente, messagerie muette)")
            return Resultat.NonAbouti("Pas de connexion adb : débogage sans fil, ou l'association de l'app à refaire.")
        }
        Journal.log("démon : connexion adb par ${if (libadb) "l'association de l'app" else "la messagerie (connexion déjà acceptée)"}")
        suspend fun sh(commande: String): String =
            if (libadb) Appairage.shell(commande) else withContext(Dispatchers.IO) { messagerie.texte(commande, 60_000) }

        // Les autorisations que JemRec accorde aussi, par le shell (WRITE_SECURE_SETTINGS : protection « development »).
        val paquet = ctx.packageName
        sh(
            "pm grant $paquet android.permission.WRITE_SECURE_SETTINGS 2>/dev/null; " +
                "appops set $paquet MANAGE_EXTERNAL_STORAGE allow 2>/dev/null; echo fin"
        )

        val empreinte = empreinteJar(ctx)
        val repond = Decisions.reponseDemon(sonde())
        if (!Decisions.doitDemarrer(repond && !DaemonClient.autreInstallation(ctx), prefs(ctx).getString(CLE_EMPREINTE, null), empreinte)) {
            return Resultat.Ok
        }

        if (repond) {
            // Seulement le nôtre : le motif « shell.Main 28473 » ne touche pas le démon de JemRec (port 28472).
            // Les crochets empêchent pkill de reconnaître la commande shell qui le lance.
            sh("pkill -f '[s]hell.Main ${Identite.PORT_DEMON}' 2>/dev/null; echo arret")
            var tentatives = 0
            while (Decisions.reponseDemon(sonde()) && tentatives < 10) {
                delay(500)
                tentatives++
            }
        }

        val source = stager(ctx)
        val verif = sh("cp '$source' '$JAR_APPAREIL' && chmod 600 '$JAR_APPAREIL' && sha256sum '$JAR_APPAREIL'")
        if (Decisions.sha256Depuis(verif) != empreinte) {
            return Resultat.Echec("La copie du démon sur le téléphone n'a pas été vérifiée. Réessayez la mise en route.")
        }

        val avant = pidsDemon(::sh)
        val lancement = demarrage(Identite.jeton(ctx), Identite.PORT_DEMON, JAR_APPAREIL, SORTIE)
        val depose = if (libadb) Appairage.ecrireFichier(lancement.fichierJeton, lancement.jeton)
            else withContext(Dispatchers.IO) { messagerie.ecrireFichier(lancement.fichierJeton, lancement.jeton, 60_000) }
        if (!depose) {
            return Resultat.Echec("Le jeton du démon n'a pas pu être déposé sur le téléphone. Réessayez la mise en route.")
        }
        val rendu = sh(lancement.commande)
        if (!rendu.contains(SIGNAL_LANCE)) {
            return Resultat.NonAbouti("Le démon n'a pas démarré (${rendu.trim().take(120).ifEmpty { "sortie vide" }}). Réessayez la mise en route.")
        }

        repeat(TENTATIVES_PONG) {
            if (Decisions.reponseDemon(sonde()) && Decisions.lancementConfirme(avant, pidsDemon(::sh))) {
                prefs(ctx).edit().putString(CLE_EMPREINTE, empreinte).commit()
                return Resultat.Ok
            }
            delay(500)
        }
        val fin = try { sh("tail -c 400 $SORTIE 2>/dev/null") } catch (_: IOException) { "" }
        return Resultat.NonAbouti(
            "Le démon n'a pas répondu après 10 s. Réessayez ; " +
                "si cela revient, envoyez le journal du démon : ${fin.trim().ifEmpty { "(vide)" }}"
        )
    }

    /**
     * Ce qui lance le démon. [commande] ne contient jamais le jeton : il est déposé dans [fichierJeton] (0600, par le
     * service sync:) avant la commande, que la commande lit puis efface avant de lancer le démon. Le jeton n'est donc ni
     * dans la ligne de commande (`ps`), ni sur l'entrée standard.
     */
    internal class Demarrage(val commande: String, val jeton: ByteArray, val fichierJeton: String)

    /** Les PID de notre démon (argument shell.Main 28473), lus par le shell du téléphone. */
    internal suspend fun pidsDemon(sh: suspend (String) -> String): Set<Int> =
        Regex("\\d+").findAll(sh("for p in \$(pidof app_process); do tr '\\000' ' ' < /proc/\$p/cmdline | grep -q '$CLASSE ${Identite.PORT_DEMON}' && echo \$p; done; echo fin"))
            .map { it.value.toInt() }.toSet()

    /** Accordée par un premier passage au shell. Sans elle, la voie de la messagerie n'a jamais été acceptée : l'essayer
     *  ferait surgir « Autoriser le débogage USB ? » en boucle chez un nouvel utilisateur dont le port 5555 est ouvert. */
    private fun shellDejaAccorde(ctx: Context): Boolean =
        ctx.checkSelfPermission(android.Manifest.permission.WRITE_SECURE_SETTINGS) == android.content.pm.PackageManager.PERMISSION_GRANTED

    /** La connexion adb de la messagerie répond-elle ? (rien n'est lancé sans une vraie réponse du shell) */
    private suspend fun connexionMessagerie(adb: Adb): Boolean = try {
        withContext(Dispatchers.IO) { adb.texte("echo telephonie-ok", 15_000).contains("telephonie-ok") }
    } catch (_: Exception) { false }

    internal fun demarrage(jeton: String, port: Int, jar: String, sortie: String): Demarrage {
        require(jeton.isNotEmpty()) { "jeton vide" }
        val commande = "umask 077; " +
            "read -r JEMREC_TOKEN < $FICHIER_JETON; rm -f $FICHIER_JETON; " +
            "[ -n \"\$JEMREC_TOKEN\" ] || { echo 'jeton absent'; exit 1; }; export JEMREC_TOKEN; " +
            "mv -f $sortie $sortie.1 2>/dev/null; " +
            "JEMREC_MODE=1 JEMREC_QUALITY=32000 JEMREC_CALL_FORM=mono " +
            "CLASSPATH=$jar setsid nohup app_process / $CLASSE $port " +
            "< /dev/null > $sortie 2>&1 & " + attente(sortie)
        return Demarrage(commande, (jeton + "\n").toByteArray(Charsets.UTF_8), FICHIER_JETON)
    }

    /**
     * La session adb ne se ferme qu'après que le démon a écrit sa sortie : sans cette attente, le processus d'arrière-plan
     * mourait avant d'être détaché (mesuré sur le Pixel, Android 17). Au plus 10 s, puis un refus explicite.
     */
    internal fun attente(sortie: String): String =
        "n=0; until [ -s $sortie ] || [ \$n -ge $ATTENTE_DEMARRAGE_S ]; do sleep 1; n=\$((n+1)); done; " +
            "if [ -s $sortie ]; then echo $SIGNAL_LANCE; else echo demarrage-non-confirme; exit 1; fi"

    /**
     * Le jar est recopié dans le dossier de fichiers externes de l'app : le shell peut le lire, pas les fichiers privés
     * (comme JemRec). Rien ne sort de l'app.
     */
    private fun stager(ctx: Context): String {
        val dossier = ctx.getExternalFilesDir(null) ?: throw IOException("stockage de l'app indisponible")
        val cible = File(dossier, JAR_ASSET)
        ctx.assets.open(JAR_ASSET).use { entree -> cible.outputStream().use { entree.copyTo(it) } }
        return cible.absolutePath
    }

    private fun empreinteJar(ctx: Context): String {
        val digest = MessageDigest.getInstance("SHA-256")
        ctx.assets.open(JAR_ASSET).use { entree ->
            val tampon = ByteArray(64 * 1024)
            while (true) {
                val n = entree.read(tampon)
                if (n < 0) break
                digest.update(tampon, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun enregistrer(ctx: Context, r: Resultat) {
        val texte = when (r) {
            is Resultat.Ok -> "Enregistrement des appels : prêt, le démon répond."
            is Resultat.Echec -> "Enregistrement des appels : arrêté. ${r.raison}"
            is Resultat.NonAbouti -> "Enregistrement des appels : pas confirmé. ${r.raison}"
        }
        prefs(ctx).edit().putString(CLE_DERNIER, texte).apply()
    }

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
