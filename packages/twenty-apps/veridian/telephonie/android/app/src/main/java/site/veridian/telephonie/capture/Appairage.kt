package site.veridian.telephonie.capture

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import io.github.muntashirakon.adb.AdbPairingRequiredException
import java.io.IOException
import java.net.InetAddress
import java.net.NetworkInterface
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.Timer
import java.util.TimerTask
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Le téléphone se connecte à lui-même par le débogage sans fil (libadb), sans PC.
 *
 * Deux services mDNS annoncés par adbd quand le débogage sans fil est actif :
 *  - [TYPE_APPAIRAGE] : le port du dialogue « Associer l'appareil avec un code » (il change à chaque ouverture) ;
 *  - [TYPE_CONNEXION] : le port de la connexion TLS (il change à chaque activation du débogage sans fil).
 *
 * L'association ne vaut qu'une fois : adbd garde la clé publique de l'app ensuite.
 * [shell] n'ouvre jamais de connexion : il faut un [connecter] réussi avant (Lancement s'en charge).
 */
object Appairage {
    /** adb ne sort que sur la boucle locale ; l'appairage aussi. */
    const val HOTE = "127.0.0.1"
    const val TYPE_APPAIRAGE = "_adb-tls-pairing._tcp"
    const val TYPE_CONNEXION = "_adb-tls-connect._tcp"

    private const val DELAI_SOCKET_S = 10L

    /** Le gestionnaire libadb, lié à l'identité ADB de l'app. Une seule connexion à la fois. */
    private class Gestionnaire(ctx: Context) : AbsAdbConnectionManager() {
        private val cle = Identite.cle(ctx)

        init {
            setApi(Build.VERSION.SDK_INT)
            // Par défaut libadb attend sans fin en tenant son verrou : un pair muet bloquerait tout.
            setTimeout(DELAI_SOCKET_S, TimeUnit.SECONDS)
        }

        override fun getPrivateKey(): PrivateKey = cle.prive
        override fun getCertificate(): Certificate = cle.certificat
        override fun getDeviceName(): String = "Telephonie CRM"
    }

    @Volatile
    private var gestionnaire: Gestionnaire? = null

    @Synchronized
    private fun gestion(ctx: Context): Gestionnaire =
        gestionnaire ?: Gestionnaire(ctx.applicationContext).also { gestionnaire = it }

    /** La connexion adb de l'app est-elle établie ? */
    fun estConnecte(): Boolean = gestionnaire?.isConnected == true

    /**
     * Port d'un service adb annoncé sur le téléphone, ou null au bout de [delaiMs].
     * Seuls les services d'une adresse locale comptent (le téléphone ne parle qu'à lui-même).
     */
    suspend fun trouverPort(ctx: Context, type: String, delaiMs: Long): Int? =
        withContext(Dispatchers.IO) { chercher(ctx, type, delaiMs) }

    /**
     * Associe l'app à ce téléphone avec le code à six chiffres affiché par Android. [hote] : 127.0.0.1 si le port vient
     * de la découverte mDNS, l'adresse Wi-Fi du téléphone si elle vient de la saisie manuelle.
     */
    suspend fun appairer(ctx: Context, hote: String, port: Int, code: String): Resultat = withContext(Dispatchers.IO) {
        try {
            if (gestion(ctx).pair(hote, port, code)) {
                Resultat.Ok
            } else {
                Resultat.Echec("Code refusé. Rouvrez « Associer l'appareil avec un code d'association » pour un code neuf, puis réessayez.")
            }
        } catch (e: IOException) {
            Resultat.NonAbouti("Association impossible, adb ne répond pas : ${e.message ?: e.javaClass.simpleName}")
        } catch (e: Exception) {
            Resultat.Echec("Code refusé ou association interrompue (${e.javaClass.simpleName}). Rouvrez le dialogue et réessayez.")
        }
    }

    /** Connexion adb à ce téléphone, par le port TLS du débogage sans fil. */
    suspend fun connecter(ctx: Context): Resultat = withContext(Dispatchers.IO) {
        val port = chercher(ctx, TYPE_CONNEXION, 8_000)
            ?: return@withContext Resultat.NonAbouti("Débogage sans fil introuvable. En Wi-Fi, désactivez « Débogage sans fil », réactivez-le, puis réessayez.")
        val g = gestion(ctx)
        try {
            g.connect(HOTE, port)
            // connect() rend faux aussi quand la connexion existe déjà : on regarde l'état, pas la valeur.
            if (g.isConnected) Resultat.Ok
            else Resultat.NonAbouti("Connexion adb non établie. Réessayez dans un instant.")
        } catch (e: AdbPairingRequiredException) {
            Resultat.Echec("Ce téléphone n'est pas encore associé : refaites l'étape « Associer le téléphone ».")
        } catch (e: Exception) {
            Resultat.NonAbouti("Connexion adb impossible : ${e.message ?: e.javaClass.simpleName}")
        }
    }

    /**
     * Commande du shell du téléphone (uid 2000) ; rend sa sortie complète.
     * Lève [IOException] si l'app n'est pas connectée ou si le délai est dépassé.
     */
    suspend fun shell(commande: String): String = withContext(Dispatchers.IO) { executer(commande, null) }

    /**
     * Dépose [donnees] dans [chemin] du téléphone par le service sync: (mode 0600). Le jeton du démon passe ainsi :
     * il n'entre ni dans la ligne de commande, ni sur l'entrée standard du shell.
     */
    suspend fun ecrireFichier(chemin: String, donnees: ByteArray): Boolean = withContext(Dispatchers.IO) {
        val g = gestionnaire?.takeIf { it.isConnected } ?: throw IOException("adb non connecté")
        val flux = g.openStream("sync:")
        val garde = Timer(true)
        garde.schedule(object : TimerTask() {
            override fun run() {
                try { flux.close() } catch (_: Exception) {}
            }
        }, DELAI_COMMANDE_MS)
        try {
            flux.openOutputStream().apply { write(SyncFichier.envoi(chemin, donnees)); flush() }
            SyncFichier.reussi(lire(flux.openInputStream(), 4))
        } finally {
            garde.cancel()
            try { flux.close() } catch (_: Exception) {}
        }
    }

    /** `readNBytes` n'existe qu'à partir d'Android 13. */
    private fun lire(flux: java.io.InputStream, combien: Int): ByteArray {
        val lu = ByteArray(combien)
        var n = 0
        do { val k = flux.read(lu, n, combien - n); if (k > 0) n += k } while (k > 0 && n < combien)
        return lu.copyOf(n)
    }

    private fun executer(commande: String, entree: String?): String {
        val g = gestionnaire?.takeIf { it.isConnected } ?: throw IOException("adb non connecté")
        val flux = g.openStream("shell:$commande")
        // Une commande qui ne finit jamais ne doit pas bloquer la mise en route : on ferme le flux au bout du délai.
        val garde = Timer(true)
        garde.schedule(object : TimerTask() {
            override fun run() {
                try { flux.close() } catch (_: Exception) {}
            }
        }, DELAI_COMMANDE_MS)
        try {
            if (entree != null) {
                // Pas de fermeture ici : la fermeture de l'entrée couperait la commande avant sa lecture.
                flux.openOutputStream().apply { write(entree.toByteArray(Charsets.UTF_8)); flush() }
            }
            return flux.openInputStream().readBytes().toString(Charsets.UTF_8)
        } finally {
            garde.cancel()
            try { flux.close() } catch (_: Exception) {}
        }
    }

    private const val DELAI_COMMANDE_MS = 60_000L

    private fun chercher(ctx: Context, type: String, delaiMs: Long): Int? {
        val nsd = ctx.getSystemService(NsdManager::class.java) ?: return null
        val trouve = CountDownLatch(1)
        val port = AtomicInteger(0)
        val ecoute = object : NsdManager.DiscoveryListener {
            override fun onStartDiscoveryFailed(serviceType: String?, errorCode: Int) { trouve.countDown() }
            override fun onStopDiscoveryFailed(serviceType: String?, errorCode: Int) {}
            override fun onDiscoveryStarted(serviceType: String?) {}
            override fun onDiscoveryStopped(serviceType: String?) {}
            override fun onServiceLost(serviceInfo: NsdServiceInfo?) {}
            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                @Suppress("DEPRECATION") // resolveService : seule voie disponible à minSdk 31 pour lire le port
                nsd.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(serviceInfo: NsdServiceInfo?, errorCode: Int) {}
                    override fun onServiceResolved(resolu: NsdServiceInfo) {
                        if (adressesDe(resolu).any { estLocale(it) }) {
                            port.set(resolu.port)
                            trouve.countDown()
                        }
                    }
                })
            }
        }
        return try {
            nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, ecoute)
            trouve.await(delaiMs, TimeUnit.MILLISECONDS)
            port.get().takeIf { it > 0 }
        } catch (e: Exception) {
            null
        } finally {
            try { nsd.stopServiceDiscovery(ecoute) } catch (_: Exception) {}
        }
    }

    /** `hostAddresses` n'existe qu'à partir d'Android 14 : avant, l'app plantait à l'étape du code (S10e, Android 12, 29/12/2026). */
    fun adressesDe(service: NsdServiceInfo): List<InetAddress> =
        if (Build.VERSION.SDK_INT >= 34) service.hostAddresses else @Suppress("DEPRECATION") listOfNotNull(service.host)

    private fun estLocale(adresse: InetAddress): Boolean = try {
        NetworkInterface.getNetworkInterfaces().toList().flatMap { it.inetAddresses.toList() }
            .any { it == adresse }
    } catch (_: Exception) {
        false
    }
}
