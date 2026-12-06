package site.veridian.telephonie.capture

import android.content.Context
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * Lance le démon de capture (notre copie du démon JemRec, Apache-2.0) sur le téléphone, par le shell adb de l'app.
 *
 * Le démon survit à la déconnexion adb : adb ne sert qu'à l'amorcer (docs/ARCHITECTURE.md de JemRec,
 * « ADB is a bootstrap, not a transport »). Son jeton et son mode passent par l'environnement, pas par les
 * arguments, pour ne pas rester lisibles dans /proc/<pid>/cmdline.
 */
object Lancement {
    /** Le jar du démon, rangé dans les assets par capture/construire.sh (non versionné). */
    private const val JAR_ASSET = "jemrec-capture.jar"
    private const val JAR_APPAREIL = "/data/local/tmp/telephonie-capture.jar"
    private const val SORTIE = "/data/local/tmp/telephonie-capture.out"
    private const val CLASSE = "com.jemcik.jemrec.shell.Main"

    private const val PREFS = "lancement"
    private const val CLE_EMPREINTE = "empreinte_lancee"
    private const val CLE_DERNIER = "dernier"

    /** Attente de la réponse PONG après le lancement : 20 × 500 ms. */
    private const val TENTATIVES_PONG = 20

    /**
     * Met le démon en marche, ou ne fait rien s'il tourne déjà avec le bon jar.
     * Rend [Resultat.Ok] seulement après un PONG du démon ; le reste est un [Resultat.Echec] ou [Resultat.NonAbouti].
     */
    suspend fun demarrer(ctx: Context): Resultat = withContext(Dispatchers.IO) {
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
    }

    /** Une phrase pour l'accueil : l'état de la dernière mise en route. */
    fun resume(ctx: Context): String =
        prefs(ctx).getString(CLE_DERNIER, null) ?: "Enregistrement des appels : pas encore mis en route."

    /** Le démon répond-il ? Sonde sans jeton : « P » seul répond PONG (Handshake.java). Null si rien. */
    fun sonde(): String? = try {
        Socket().use { s ->
            s.connect(InetSocketAddress(Appairage.HOTE, Identite.PORT_DEMON), 800)
            s.soTimeout = 1_500
            s.getOutputStream().write('P'.code)
            s.getOutputStream().flush()
            val tampon = ByteArray(64)
            val n = s.getInputStream().read(tampon)
            if (n > 0) String(tampon, 0, n, Charsets.US_ASCII) else null
        }
    } catch (e: IOException) {
        null
    }

    private suspend fun essayer(ctx: Context): Resultat {
        if (!Appairage.estConnecte()) {
            Appairage.connecter(ctx).let { if (it !is Resultat.Ok) return it }
        }

        // Les autorisations que JemRec accorde aussi, par le shell (WRITE_SECURE_SETTINGS : protection « development »).
        val paquet = ctx.packageName
        Appairage.shell(
            "pm grant $paquet android.permission.WRITE_SECURE_SETTINGS 2>/dev/null; " +
                "appops set $paquet MANAGE_EXTERNAL_STORAGE allow 2>/dev/null; echo fin"
        )

        val empreinte = empreinteJar(ctx)
        val repond = Decisions.reponseDemon(sonde())
        if (!Decisions.doitDemarrer(repond, prefs(ctx).getString(CLE_EMPREINTE, null), empreinte)) {
            return Resultat.Ok
        }

        if (repond) {
            // Seulement le nôtre : le motif « shell.Main 28473 » ne touche pas le démon de JemRec (port 28472).
            // Les crochets empêchent pkill de reconnaître la commande shell qui le lance.
            Appairage.shell("pkill -f '[s]hell.Main ${Identite.PORT_DEMON}' 2>/dev/null; echo arret")
            var tentatives = 0
            while (Decisions.reponseDemon(sonde()) && tentatives < 10) {
                delay(500)
                tentatives++
            }
        }

        val source = stager(ctx)
        val verif = Appairage.shell("cp '$source' '$JAR_APPAREIL' && chmod 600 '$JAR_APPAREIL' && sha256sum '$JAR_APPAREIL'")
        if (Decisions.sha256Depuis(verif) != empreinte) {
            return Resultat.Echec("La copie du démon sur le téléphone n'a pas été vérifiée. Réessayez la mise en route.")
        }

        Appairage.shell(
            "mv -f $SORTIE $SORTIE.1 2>/dev/null; " +
                "JEMREC_TOKEN=${Identite.jeton(ctx)} JEMREC_MODE=1 JEMREC_QUALITY=32000 JEMREC_CALL_FORM=mono " +
                "CLASSPATH=$JAR_APPAREIL setsid nohup app_process / $CLASSE ${Identite.PORT_DEMON} " +
                "< /dev/null > $SORTIE 2>&1 & echo lance"
        )

        repeat(TENTATIVES_PONG) {
            if (Decisions.reponseDemon(sonde())) {
                prefs(ctx).edit().putString(CLE_EMPREINTE, empreinte).commit()
                return Resultat.Ok
            }
            delay(500)
        }
        val fin = try { Appairage.shell("tail -c 400 $SORTIE 2>/dev/null") } catch (_: IOException) { "" }
        return Resultat.NonAbouti(
            "Le démon n'a pas répondu après 10 s. Réessayez ; " +
                "si cela revient, envoyez le journal du démon : ${fin.trim().ifEmpty { "(vide)" }}"
        )
    }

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
