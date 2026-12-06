/*
 * Adapté de JemRec (Apache-2.0, Copyright 2026 Yevhen Yemchynskyi, JemRec contributors), modifié par Veridian.
 *
 * Le passage du format du démon (paquets Opus, scrcpy inchangé) au fichier Ogg Opus (RFC 3533, RFC 7845).
 * Logique reprise de JemRec : la position d'une page (granule) est comptée en échantillons 48 kHz à partir des
 * paquets eux-mêmes, et non lue du flux ou de l'horloge ; la dernière page porte le drapeau de fin. Réécrit ici
 * sans les classes internes de JemRec (MediaMuxer, jointure des pages) : une page par seconde au plus.
 */
package site.veridian.telephonie.capture

import java.io.DataInputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Un fichier Ogg Opus, écrit page après page ; [terminer] clôt le flux (drapeau de fin, sans lequel rien ne le lit). */
class EcrivainOgg(private val sortie: OutputStream, private val tete: ByteArray, private val serie: Int) {
    private var sequence = 0
    private var echantillons = 0L
    private val attente = ArrayList<ByteArray>()
    private var segments = 0
    private var termine = false

    init {
        require(tete.size >= TAILLE_TETE && String(tete, 0, 8, Charsets.US_ASCII) == "OpusHead") { "ce n'est pas un OpusHead" }
        ecrirePage(TYPE_DEBUT, 0L, listOf(tete))
        ecrirePage(0, 0L, listOf(etiquettes()))
    }

    /** Un paquet audio, dans l'ordre. Un paquet vide n'a pas de place dans un fichier Ogg Opus : il est ignoré. */
    fun ecrire(paquet: ByteArray) {
        check(!termine) { "flux déjà terminé" }
        if (paquet.isEmpty()) return
        // Validé avant toute écriture : un paquet refusé ne laisse aucune trace dans le flux.
        val duree = echantillonsDe(paquet)
        val segs = segmentsDe(paquet.size)
        if (attente.isNotEmpty() && (attente.size >= PAQUETS_PAR_PAGE || segments + segs > MAX_SEGMENTS)) {
            ecrirePage(0, echantillons, attente.toList())
            attente.clear(); segments = 0
        }
        attente += paquet
        segments += segs
        echantillons += duree
    }

    /** Écrit ce qui reste, marqué comme dernière page. */
    fun terminer() {
        check(!termine) { "flux déjà terminé" }
        termine = true
        ecrirePage(TYPE_FIN, echantillons, attente.toList())
        attente.clear(); segments = 0
        sortie.flush()
    }

    /** Nombre d'échantillons 48 kHz écrits jusqu'ici (la position du flux). */
    val position: Long get() = echantillons

    private fun etiquettes(): ByteArray {
        val fournisseur = "telephonie".toByteArray(Charsets.UTF_8)
        return ByteBuffer.allocate(8 + 4 + fournisseur.size + 4).order(ByteOrder.LITTLE_ENDIAN)
            .put("OpusTags".toByteArray(Charsets.US_ASCII)).putInt(fournisseur.size).put(fournisseur).putInt(0).array()
    }

    private fun ecrirePage(type: Int, granule: Long, paquets: List<ByteArray>) {
        val lacets = ArrayList<Int>()
        for (p in paquets) {
            var reste = p.size
            while (reste >= 255) { lacets += 255; reste -= 255 }
            lacets += reste
        }
        check(lacets.size <= MAX_SEGMENTS) { "page trop longue" }
        val corps = paquets.sumOf { it.size }
        val octets = ByteBuffer.allocate(ENTETE + lacets.size + corps).order(ByteOrder.LITTLE_ENDIAN)
        octets.put("OggS".toByteArray(Charsets.US_ASCII)).put(0.toByte()).put(type.toByte()).putLong(granule)
            .putInt(serie).putInt(sequence++).putInt(0).put(lacets.size.toByte())
        lacets.forEach { octets.put(it.toByte()) }
        paquets.forEach { octets.put(it) }
        val tampon = octets.array()
        ByteBuffer.wrap(tampon, 22, 4).order(ByteOrder.LITTLE_ENDIAN).putInt(crc(tampon))
        sortie.write(tampon)
    }

    companion object {
        const val TAILLE_TETE = 19
        private const val ENTETE = 27
        private const val TYPE_DEBUT = 2
        private const val TYPE_FIN = 4
        private const val MAX_SEGMENTS = 255
        /** Une page par seconde environ : 50 paquets de 20 ms. */
        private const val PAQUETS_PAR_PAGE = 50

        /** Ogg : polynôme 0x04c11db7, sans inversion, valeur initiale 0, sans XOR final. */
        private val TABLE = IntArray(256) { i ->
            var r = i shl 24
            repeat(8) { r = if (r and 0x80000000.toInt() != 0) (r shl 1) xor 0x04c11db7 else r shl 1 }
            r
        }

        fun crc(octets: ByteArray): Int {
            var c = 0
            for (i in octets.indices) {
                // Le champ CRC lui-même compte pour zéro.
                val b = if (i in 22..25) 0 else octets[i].toInt() and 0xff
                c = (c shl 8) xor TABLE[((c ushr 24) xor b) and 0xff]
            }
            return c
        }

        private fun segmentsDe(taille: Int): Int = taille / 255 + 1

        /**
         * Échantillons 48 kHz d'un paquet Opus, d'après son TOC (RFC 6716, 3.1) : configuration, code de trames.
         * Un paquet invalide lève une exception (le fichier du démon reste alors où il est).
         */
        fun echantillonsDe(paquet: ByteArray): Int {
            require(paquet.isNotEmpty()) { "paquet vide" }
            val toc = paquet[0].toInt() and 0xff
            val config = toc shr 3
            val code = toc and 3
            val parTrame = when {
                config < 12 -> intArrayOf(480, 960, 1920, 2880)[config % 4]
                config < 16 -> intArrayOf(480, 960)[config % 2]
                else -> intArrayOf(120, 240, 480, 960)[config % 4]
            }
            val trames = when (code) {
                0 -> 1
                1, 2 -> 2
                else -> {
                    require(paquet.size >= 2) { "paquet de code 3 tronqué" }
                    paquet[1].toInt() and 0x3f
                }
            }
            require(trames >= 1) { "aucune trame" }
            return parTrame * trames
        }
    }
}

/**
 * Le fichier .dat du démon, lu : « opus » puis les paquets (8 octets de pts avec drapeaux, 4 octets de longueur,
 * charge utile). Le premier paquet de configuration est l'OpusHead. Tout ce qui n'est pas du format lève une exception.
 */
object DatVersOgg {
    /** Drapeau de configuration dans les bits de tête du pts (scrcpy, AudioStream.FLAG_CONFIG). */
    private const val FLAG_CONFIG = 1L shl 62
    private const val MAX_PAQUET = 1 shl 20

    /** Convertit [entree] (corps du .dat, sans la longueur de tête) en Ogg Opus sur [sortie]. Rend le nombre de paquets audio. */
    fun convertir(entree: InputStream, sortie: OutputStream, serie: Int = 1): Int {
        val flux = DataInputStream(entree.buffered())
        val codec = ByteArray(4)
        flux.readFully(codec)
        require(String(codec, Charsets.US_ASCII) == "opus") { "codec inattendu" }
        var tete: ByteArray? = null
        var ecrivain: EcrivainOgg? = null
        var paquets = 0
        while (true) {
            val brut = try { flux.readLong() } catch (_: EOFException) { break }
            val longueur = flux.readInt()
            require(longueur in 0..MAX_PAQUET) { "longueur de paquet absurde" }
            val charge = ByteArray(longueur)
            try { flux.readFully(charge) } catch (_: EOFException) { throw IllegalStateException("fichier tronqué") }
            if (brut and FLAG_CONFIG != 0L) {
                tete = charge
                continue
            }
            if (longueur == 0) continue
            val e = ecrivain ?: EcrivainOgg(sortie, tete ?: throw IllegalStateException("pas d'OpusHead"), serie).also { ecrivain = it }
            e.ecrire(charge)
            paquets++
        }
        val fin = ecrivain ?: EcrivainOgg(sortie, tete ?: throw IllegalStateException("pas d'OpusHead"), serie)
        fin.terminer()
        return paquets
    }
}
