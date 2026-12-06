package site.veridian.telephonie.capture

import android.content.Context
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64

/**
 * Ce que l'app possède pour le démon de capture et pour adb : un jeton, et une identité ADB propre à l'app.
 *
 * Rangés dans les préférences privées de l'app (sauvegarde désactivée dans le manifeste), jamais affichés.
 * Distincts de la clé de [site.veridian.telephonie.Adb] : deux clés, deux appairages.
 */
object Identite {
    /** Port de notre démon. JemRec garde le 28472 : les deux peuvent tourner ensemble. */
    const val PORT_DEMON = 28473

    private const val PREFS = "capture"
    private const val CLE_JETON = "jeton"
    private const val CLE_PRIVEE = "cle_privee"
    private const val CLE_CERTIFICAT = "cle_certificat"
    private val verrou = Any()

    /** Clé privée et certificat X.509 auto-signé, au format attendu par libadb. */
    class Cle(val prive: PrivateKey, val certificat: X509Certificate)

    /** Port d'association saisi à la main (secours du mDNS), 0 ou absent = aucun. */
    fun portManuel(ctx: Context): Int? = prefs(ctx).getInt("port_manuel", 0).takeIf { it > 0 }
    fun posePortManuel(ctx: Context, port: Int) { prefs(ctx).edit().putInt("port_manuel", port).apply() }

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** 32 octets aléatoires en hexadécimal (64 caractères), créés une fois. */
    fun jeton(ctx: Context): String {
        synchronized(verrou) {
            val p = prefs(ctx)
            p.getString(CLE_JETON, null)?.let { return it }
            val octets = ByteArray(32).also { SecureRandom().nextBytes(it) }
            val hex = octets.joinToString("") { "%02x".format(it) }
            check(p.edit().putString(CLE_JETON, hex).commit()) { "jeton non enregistré" }
            return hex
        }
    }

    /** Identité ADB de l'app : RSA 2048 et certificat, créés une fois. */
    fun cle(ctx: Context): Cle {
        synchronized(verrou) {
            val p = prefs(ctx)
            val prive = p.getString(CLE_PRIVEE, null)
            val certificat = p.getString(CLE_CERTIFICAT, null)
            if (prive != null && certificat != null) {
                runCatching { charger(prive, certificat) }.getOrNull()?.let { return it }
            }
            val neuve = generer()
            check(p.edit()
                .putString(CLE_PRIVEE, Base64.getEncoder().encodeToString(neuve.prive.encoded))
                .putString(CLE_CERTIFICAT, Base64.getEncoder().encodeToString(neuve.certificat.encoded))
                .commit()) { "identité ADB non enregistrée" }
            return neuve
        }
    }

    private fun charger(prive: String, certificat: String): Cle {
        val clePrivee = KeyFactory.getInstance("RSA")
            .generatePrivate(PKCS8EncodedKeySpec(Base64.getDecoder().decode(prive)))
        val cert = CertificateFactory.getInstance("X.509")
            .generateCertificate(Base64.getDecoder().decode(certificat).inputStream()) as X509Certificate
        return Cle(clePrivee, cert)
    }

    private fun generer(): Cle {
        val paire = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        return Cle(paire.private, certificatAutoSigne(paire.private, paire.public))
    }

    /** Certificat X.509 v3 minimal, signé SHA256withRSA par la clé elle-même (libadb ne lit que la clé publique). */
    private fun certificatAutoSigne(prive: PrivateKey, publique: PublicKey): X509Certificate {
        val algo = Der.suite(Der.oid("1.2.840.113549.1.1.11"), Der.nul())
        val nom = Der.suite(Der.ensemble(Der.suite(Der.oid("2.5.4.3"), Der.utf8("telephonie-capture"))))
        val validite = Der.suite(Der.temps("250101000000Z"), Der.temps("450101000000Z"))
        val numeroSerie = BigInteger(63, SecureRandom()).add(BigInteger.ONE)
        val tbs = Der.suite(
            Der.contexte0(Der.entier(BigInteger.valueOf(2))),
            Der.entier(numeroSerie),
            algo, nom, validite, nom,
            publique.encoded,
        )
        val signature = Signature.getInstance("SHA256withRSA").apply { initSign(prive); update(tbs) }.sign()
        val der = Der.suite(tbs, algo, Der.bits(signature))
        return CertificateFactory.getInstance("X.509").generateCertificate(der.inputStream()) as X509Certificate
    }

    /** Le strict nécessaire de DER (ASN.1) pour un certificat. */
    private object Der {
        fun tlv(etiquette: Int, contenu: ByteArray): ByteArray {
            val n = contenu.size
            val longueur = when {
                n < 0x80 -> byteArrayOf(n.toByte())
                n < 0x100 -> byteArrayOf(0x81.toByte(), n.toByte())
                n < 0x10000 -> byteArrayOf(0x82.toByte(), (n shr 8).toByte(), n.toByte())
                else -> byteArrayOf(0x83.toByte(), (n shr 16).toByte(), (n shr 8).toByte(), n.toByte())
            }
            return byteArrayOf(etiquette.toByte()) + longueur + contenu
        }

        private fun concat(morceaux: Array<out ByteArray>): ByteArray {
            val sortie = ByteArrayOutputStream()
            morceaux.forEach { sortie.write(it) }
            return sortie.toByteArray()
        }

        fun suite(vararg morceaux: ByteArray) = tlv(0x30, concat(morceaux))
        fun ensemble(vararg morceaux: ByteArray) = tlv(0x31, concat(morceaux))
        fun entier(v: BigInteger) = tlv(0x02, v.toByteArray())
        fun contexte0(contenu: ByteArray) = tlv(0xA0, contenu)
        fun utf8(s: String) = tlv(0x0C, s.toByteArray(Charsets.UTF_8))
        fun temps(s: String) = tlv(0x17, s.toByteArray(Charsets.US_ASCII))
        fun nul() = byteArrayOf(0x05, 0x00)
        fun bits(contenu: ByteArray) = tlv(0x03, byteArrayOf(0) + contenu)

        /** OID en DER : premier octet 40 * a + b, puis base 128 avec le bit de suite. */
        fun oid(texte: String): ByteArray {
            val p = texte.split('.').map { it.toLong() }
            val sortie = ByteArrayOutputStream()
            sortie.write((p[0] * 40 + p[1]).toInt())
            for (v in p.drop(2)) {
                val groupes = ArrayList<Int>()
                var x = v
                do {
                    groupes.add(0, (x and 0x7F).toInt())
                    x = x shr 7
                } while (x > 0)
                for (i in groupes.indices) sortie.write(groupes[i] or (if (i < groupes.size - 1) 0x80 else 0))
            }
            return tlv(0x06, sortie.toByteArray())
        }
    }
}
