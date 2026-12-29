package site.veridian.telephonie.capture

import android.content.Context
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.EOFException
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Ce que le démon a répondu, en trois états (CLAUDE.md, §5) : une valeur mesurée, un échec à cause connue, ou rien
 * de mesuré (délai, connexion coupée) : à refaire, pas à conclure.
 */
sealed interface Lecture<out T> {
    class Ok<out T>(val valeur: T) : Lecture<T>
    class Echec(val raison: String) : Lecture<Nothing>
    class NonAbouti(val raison: String) : Lecture<Nothing>
}

/**
 * Le protocole du démon (Handshake.java, Wire.java, Commands.java de capture/shellserver), sans Android ni réseau :
 * ce qui se teste sur la JVM. Les fixtures de capture/shellserver/tests/fixtures font foi.
 */
object Protocole {
    const val ETIQUETTE_DEMON = "jemrec-daemon"
    const val ETIQUETTE_CLIENT = "jemrec-client"
    const val NONCE = 16
    const val PREUVE = 32
    /** Le démon annonce dans son PONG qu'un fichier part avec sa longueur (8 octets, big-endian). */
    const val MOT_LONGUEUR = "fetch-length"
    /** Réponse de F quand le fichier n'existe plus, ou est en cours d'écriture. */
    const val GONE = "gone"
    private val NOM_ENREGISTREMENT = Regex("telephonie_rec_\\d{1,15}[A-Za-z0-9_.-]*\\.dat")

    /** Réponse de « P » : version, build et capacités (mots après le build). Une ligne « PONG » seule est la version 1. */
    data class Pong(val version: Int, val build: String?, val capacites: Set<String>, val brut: String) {
        val annonceLongueur: Boolean get() = MOT_LONGUEUR in capacites
    }

    fun analysePong(ligne: String?): Pong? {
        val texte = ligne?.trim() ?: return null
        if (!texte.startsWith("PONG")) return null
        val mots = texte.split(' ').filter { it.isNotEmpty() }
        return Pong(
            version = mots.getOrNull(1)?.toIntOrNull() ?: 1,
            build = mots.getOrNull(2),
            capacites = mots.drop(3).toSet(),
            brut = texte,
        )
    }

    /** HMAC-SHA256, clé = le jeton (texte UTF-8, tel que le démon le prend), message = étiquette | Nc | Nd. */
    fun preuve(etiquette: String, jeton: String, nonceClient: ByteArray, nonceDemon: ByteArray): ByteArray {
        require(jeton.isNotEmpty()) { "jeton vide" }
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(jeton.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        mac.update(etiquette.toByteArray(Charsets.UTF_8))
        mac.update(nonceClient)
        mac.update(nonceDemon)
        return mac.doFinal()
    }

    fun preuveDemon(jeton: String, nonceClient: ByteArray, nonceDemon: ByteArray): ByteArray =
        preuve(ETIQUETTE_DEMON, jeton, nonceClient, nonceDemon)

    fun preuveClient(jeton: String, nonceClient: ByteArray, nonceDemon: ByteArray): ByteArray =
        preuve(ETIQUETTE_CLIENT, jeton, nonceClient, nonceDemon)

    /** Un nom d'argument (Wire.readName) : longueur sur deux octets, big-endian, puis le nom en UTF-8. */
    fun nomEncode(nom: String): ByteArray {
        val octets = nom.toByteArray(Charsets.UTF_8)
        require(octets.size in 1..512) { "nom de longueur impossible" }
        return ByteBuffer.allocate(2 + octets.size).putShort(octets.size.toShort()).put(octets).array()
    }

    /** Un enregistrement du démon, et seulement ceux-là : telephonie_rec_<ms>…dat. */
    fun estNomDemon(nom: String): Boolean = NOM_ENREGISTREMENT.matches(nom)
}

/**
 * Client du démon de capture sur 127.0.0.1:[Identite.PORT_DEMON] : une commande par connexion, chacune précédée de la
 * poignée de main (l'app prouve qu'elle connaît le jeton, et le démon le prouve en premier).
 *
 * Aucune exception ne remonte : chaque appel rend une [Lecture]. Un délai ou une coupure est un [Lecture.NonAbouti].
 */
object DaemonClient {
    private const val HOTE = "127.0.0.1"
    private const val DELAI_CONNEXION_MS = 800
    private const val DELAI_PING_MS = 1_500
    private const val DELAI_POIGNEE_MS = 3_000
    private const val DELAI_REPONSE_MS = 3_000
    private const val DELAI_LISTE_MS = 10_000
    private const val DELAI_COPIE_MS = 30_000
    private const val LIGNE_MAX = 512
    private val aleatoire = SecureRandom()

    /** Sonde sans jeton : « P » répond « PONG … » (Handshake.java). Null si rien ne répond. */
    fun ping(port: Int = Identite.PORT_DEMON): Protocole.Pong? = try {
        Socket().use { s ->
            s.connect(InetSocketAddress(HOTE, port), DELAI_CONNEXION_MS)
            s.soTimeout = DELAI_PING_MS
            s.getOutputStream().apply { write('P'.code); flush() }
            Protocole.analysePong(lireLigne(s.getInputStream()))
        }
    } catch (_: IOException) {
        null
    }

    /**
     * Le démon qui répond a été lancé par une installation précédente de l'app : il ignore notre jeton. PONG ne le dit pas,
     * et l'app se croyait prête sans pouvoir lire un seul appel (réinstallation sur un S10e, 29/12/2026). Un délai ou une
     * coupure ne conclut rien : seul un refus prouvé compte.
     */
    fun autreInstallation(ctx: Context): Boolean = liste(ctx) is Lecture.Echec

    /** LIST : les noms d'enregistrements, lus jusqu'à « end N ». Une liste sans sa fin n'est pas une réponse. */
    fun liste(ctx: Context, port: Int = Identite.PORT_DEMON): Lecture<List<String>> =
        avec(ctx, port, byteArrayOf('L'.code.toByte()), DELAI_LISTE_MS) { entree -> lireListe(entree) }

    /**
     * FETCH : le fichier entier dans [dest]. Un fichier absent ou en cours d'écriture est un [Lecture.Echec] ; une copie
     * coupée est un [Lecture.NonAbouti], et [dest] est effacé. Rien n'est supprimé côté démon ici.
     */
    fun recupere(ctx: Context, nom: String, dest: File, port: Int = Identite.PORT_DEMON): Lecture<Long> {
        if (!Protocole.estNomDemon(nom)) return Lecture.Echec("nom refusé : $nom")
        val commande = byteArrayOf('F'.code.toByte()) + Protocole.nomEncode(nom)
        return avec(ctx, port, commande, DELAI_COPIE_MS) { entree -> lireCopie(entree, dest) }
    }

    /** DELETE : à n'appeler qu'une fois le fichier rangé à l'app. */
    fun supprime(ctx: Context, nom: String, port: Int = Identite.PORT_DEMON): Lecture<Unit> {
        if (!Protocole.estNomDemon(nom)) return Lecture.Echec("nom refusé : $nom")
        val commande = byteArrayOf('D'.code.toByte()) + Protocole.nomEncode(nom)
        return avec(ctx, port, commande, DELAI_REPONSE_MS) { entree ->
            when (lireLigne(entree)) {
                "OK" -> Lecture.Ok(Unit)
                "NO" -> Lecture.Echec("le démon n'a pas supprimé $nom")
                null -> Lecture.NonAbouti("pas de réponse à la suppression")
                else -> Lecture.NonAbouti("réponse inattendue à la suppression")
            }
        }
    }

    /** E : le mode d'enregistrement du démon (0 arrêté, 1 automatique, 2 à la demande). Rend le mode en vigueur. */
    fun mode(ctx: Context, valeur: Int, port: Int = Identite.PORT_DEMON): Lecture<Int> {
        require(valeur in 0..2) { "mode inconnu" }
        return avec(ctx, port, byteArrayOf('E'.code.toByte(), valeur.toByte()), DELAI_REPONSE_MS) { entree ->
            lireLigne(entree)?.toIntOrNull()?.let { Lecture.Ok(it) } ?: Lecture.NonAbouti("mode non confirmé")
        }
    }

    /**
     * Une connexion prouvée : 'A' et Nc, la preuve du démon vérifiée (sinon un [Lecture.Echec]: un autre processus tient
     * le port, ou le jeton ne correspond pas), puis la preuve de l'app et [commande], et [lire] sur la réponse.
     */
    private fun <T> avec(
        ctx: Context, port: Int, commande: ByteArray, delaiMs: Int, lire: (DataInputStream) -> Lecture<T>,
    ): Lecture<T> {
        val jeton = try { Identite.jeton(ctx) } catch (_: Exception) { return Lecture.NonAbouti("jeton illisible") }
        if (jeton.isEmpty()) return Lecture.Echec("pas de jeton : refaire la mise en route")
        return try {
            Socket().use { s ->
                s.connect(InetSocketAddress(HOTE, port), DELAI_CONNEXION_MS)
                s.soTimeout = DELAI_POIGNEE_MS
                val sortie: OutputStream = s.getOutputStream()
                val entree = DataInputStream(s.getInputStream().buffered())
                val nonceClient = ByteArray(Protocole.NONCE).also { aleatoire.nextBytes(it) }
                sortie.write('A'.code)
                sortie.write(nonceClient)
                sortie.flush()
                val nonceDemon = ByteArray(Protocole.NONCE).also { entree.readFully(it) }
                val preuveDemon = ByteArray(Protocole.PREUVE).also { entree.readFully(it) }
                if (!MessageDigest.isEqual(preuveDemon, Protocole.preuveDemon(jeton, nonceClient, nonceDemon))) {
                    return Lecture.Echec("le démon sur ce port ne prouve pas qu'il connaît le jeton")
                }
                sortie.write(Protocole.preuveClient(jeton, nonceClient, nonceDemon))
                sortie.write(commande)
                sortie.flush()
                s.soTimeout = delaiMs
                lire(entree)
            }
        } catch (_: EOFException) {
            Lecture.NonAbouti("le démon a fermé la connexion")
        } catch (e: IOException) {
            Lecture.NonAbouti("démon injoignable (${e.javaClass.simpleName})")
        }
    }

    internal fun lireListe(entree: InputStream): Lecture<List<String>> {
        val noms = ArrayList<String>()
        while (true) {
            val ligne = lireLigne(entree) ?: return Lecture.NonAbouti("liste sans sa fin (« end N ») : réponse coupée")
            if (ligne.startsWith("end ")) {
                val annonce = ligne.removePrefix("end ").trim().toIntOrNull()
                    ?: return Lecture.NonAbouti("fin de liste illisible")
                return if (annonce == noms.size) Lecture.Ok(noms.filter { Protocole.estNomDemon(it) })
                else Lecture.NonAbouti("liste annoncée à $annonce noms, ${noms.size} reçus")
            }
            noms += ligne
        }
    }

    internal fun lireCopie(entree: DataInputStream, dest: File): Lecture<Long> {
        val premier = ByteArray(4)
        try { entree.readFully(premier) } catch (_: EOFException) { return Lecture.NonAbouti("réponse vide : coupée") }
        if (String(premier, Charsets.US_ASCII) == Protocole.GONE) {
            return Lecture.Echec("le démon n'a plus ce fichier (déjà récupéré, ou en cours d'écriture)")
        }
        // Un fichier de moins de 4 Gio a ses quatre premiers octets à zéro : une réponse d'un autre type est un démon ancien.
        if (premier.any { it != 0.toByte() }) return Lecture.Echec("démon sans longueur de fichier : mise à jour requise")
        val reste = ByteArray(4)
        try { entree.readFully(reste) } catch (_: EOFException) { return Lecture.NonAbouti("longueur coupée") }
        val longueur = ByteBuffer.wrap(premier + reste).long
        if (longueur < 0) return Lecture.NonAbouti("longueur absurde")
        var ecrit = 0L
        try {
            FileOutputStream(dest).use { out ->
                val tampon = ByteArray(64 * 1024)
                while (ecrit < longueur) {
                    val n = entree.read(tampon, 0, minOf(tampon.size.toLong(), longueur - ecrit).toInt())
                    if (n < 0) break
                    out.write(tampon, 0, n)
                    ecrit += n
                }
            }
        } catch (e: IOException) {
            dest.delete()
            return Lecture.NonAbouti("copie interrompue (${e.javaClass.simpleName})")
        }
        if (ecrit != longueur) {
            dest.delete()
            return Lecture.NonAbouti("copie coupée : $ecrit octets sur $longueur. Rien n'est supprimé côté démon.")
        }
        return Lecture.Ok(longueur)
    }

    /** Une ligne du démon, sans son retour à la ligne ; null si rien n'est arrivé avant la fin du flux ou le délai. */
    internal fun lireLigne(entree: InputStream): String? {
        val tampon = ByteArrayOutputStream()
        while (tampon.size() < LIGNE_MAX) {
            val c = entree.read()
            if (c < 0 || c == '\n'.code) break
            tampon.write(c)
        }
        return if (tampon.size() == 0) null else tampon.toString(Charsets.UTF_8.name()).trim()
    }
}
