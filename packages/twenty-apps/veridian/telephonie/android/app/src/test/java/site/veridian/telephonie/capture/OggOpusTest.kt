package site.veridian.telephonie.capture

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Le passage du démon au fichier Ogg Opus : en-têtes, CRC, positions, lacets, et la conversion d'un .dat. */
class OggOpusTest {

    /** Un OpusHead de 19 octets : canaux 1, pré-saut 312, 48 kHz. */
    private fun tete(): ByteArray = ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN)
        .put("OpusHead".toByteArray(Charsets.US_ASCII)).put(1.toByte()).put(1.toByte())
        .putShort(312).putInt(48_000).putShort(0).put(0.toByte()).array()

    /** Un paquet Opus de TOC [toc] (20 ms par défaut : config 31 ou 1, code 0). */
    private fun paquet(toc: Int = 0xFC, taille: Int = 4): ByteArray =
        ByteArray(taille) { i -> if (i == 0) toc.toByte() else (i * 7).toByte() }

    private fun ecrire(paquets: List<ByteArray>): ByteArray {
        val s = ByteArrayOutputStream()
        val e = EcrivainOgg(s, tete(), 42)
        paquets.forEach { e.ecrire(it) }
        e.terminer()
        return s.toByteArray()
    }

    private data class Page(val type: Int, val granule: Long, val paquets: List<ByteArray>, val octets: ByteArray)

    /** Découpe un flux Ogg en pages, et chaque page en paquets selon ses lacets. */
    private fun pages(o: ByteArray): List<Page> {
        val tampon = ByteBuffer.wrap(o).order(ByteOrder.LITTLE_ENDIAN)
        val sortie = ArrayList<Page>()
        var debut = 0
        while (debut < o.size) {
            assertEquals("OggS", String(o, debut, 4, Charsets.US_ASCII))
            val type = o[debut + 5].toInt() and 0xff
            val granule = tampon.getLong(debut + 6)
            val segments = o[debut + 26].toInt() and 0xff
            val lacets = (0 until segments).map { o[debut + 27 + it].toInt() and 0xff }
            var position = debut + 27 + segments
            val paquets = ArrayList<ByteArray>()
            var courant = ByteArrayOutputStream()
            for (l in lacets) {
                courant.write(o, position, l)
                position += l
                if (l < 255) { paquets += courant.toByteArray(); courant = ByteArrayOutputStream() }
            }
            sortie += Page(type, granule, paquets, o.copyOfRange(debut, position))
            debut = position
        }
        return sortie
    }

    /** CRC d'Ogg, bit à bit (autre algorithme que la table de l'écrivain), champ CRC compté pour zéro. */
    private fun crcDeReference(page: ByteArray): Int {
        var crc = 0
        for (i in page.indices) {
            val b = if (i in 22..25) 0 else page[i].toInt() and 0xff
            crc = crc xor (b shl 24)
            repeat(8) { crc = if (crc and 0x80000000.toInt() != 0) (crc shl 1) xor 0x04C11DB7 else crc shl 1 }
        }
        return crc
    }

    @Test
    fun laPremierePageEstLOpusHead() {
        val p = pages(ecrire(listOf(paquet())))
        assertEquals(2, p[0].type)
        assertEquals(0L, p[0].granule)
        assertArrayEquals(tete(), p[0].paquets[0])
    }

    @Test
    fun laDeuxiemePageEstLesEtiquettes() {
        val p = pages(ecrire(listOf(paquet())))
        val etiquettes = p[1].paquets[0]
        assertEquals("OpusTags", String(etiquettes, 0, 8, Charsets.US_ASCII))
    }

    @Test
    fun leCrcDeChaquePageEstCeluiDeLaReference() {
        val o = ecrire((1..120).map { paquet(taille = 3 + it % 9) })
        var debut = 0
        for (page in pages(o)) {
            val stocke = ByteBuffer.wrap(o, debut + 22, 4).order(ByteOrder.LITTLE_ENDIAN).int
            assertEquals(crcDeReference(page.octets), stocke)
            debut += page.octets.size
        }
    }

    @Test
    fun lesPositionsCroissentEtLaDernierePageEstMarqueeFin() {
        // 120 paquets de 20 ms (960 échantillons 48 kHz chacun) : pages de 50, 50 et 20 paquets.
        val o = ecrire(List(120) { paquet() })
        val audio = pages(o).drop(2)
        assertEquals(3, audio.size)
        assertEquals(listOf(50 * 960L, 100 * 960L, 120 * 960L), audio.map { it.granule })
        assertTrue(audio.zipWithNext().all { (a, b) -> a.granule < b.granule })
        assertEquals(4, audio.last().type)
        assertEquals(0, audio.first().type and 4)
    }

    @Test
    fun leLacetCouvreLesPaquetsDeTaillesDifferentes() {
        val entrees = listOf(paquet(taille = 1), paquet(taille = 255), paquet(taille = 300), paquet(taille = 600))
        val sortis = pages(ecrire(entrees)).drop(2).flatMap { it.paquets }
        // Comparaison du contenu : une List<ByteArray> se compare par référence.
        assertEquals(entrees.map { it.toList() }, sortis.map { it.toList() })
    }

    @Test
    fun laDureeDUnPaquetVientDeSonTOC() {
        assertEquals(960, EcrivainOgg.echantillonsDe(byteArrayOf(0xFC.toByte(), 0)))  // config 31, code 0 : 20 ms
        assertEquals(120, EcrivainOgg.echantillonsDe(byteArrayOf(0x80.toByte(), 0)))  // config 16 : 2,5 ms
        assertEquals(960, EcrivainOgg.echantillonsDe(byteArrayOf(0x08, 0)))           // config 1 : SILK 20 ms
        assertEquals(960, EcrivainOgg.echantillonsDe(byteArrayOf(0x01, 0)))           // code 1 : deux trames de 10 ms
        assertEquals(2880, EcrivainOgg.echantillonsDe(byteArrayOf(0x03, 0x06)))       // code 3 : six trames de 10 ms
    }

    @Test
    fun unDatSeConvertitEtLesPaquetsVidesSontIgnores() {
        val datte = ByteArrayOutputStream()
        datte.write("opus".toByteArray(Charsets.US_ASCII))
        fun enregistrement(pts: Long, charge: ByteArray) {
            datte.write(ByteBuffer.allocate(8).putLong(pts).array())
            datte.write(ByteBuffer.allocate(4).putInt(charge.size).array())
            datte.write(charge)
        }
        enregistrement(1L shl 62, tete())            // configuration : l'OpusHead
        enregistrement(0L, paquet())
        enregistrement(20_000L, ByteArray(0))         // vide : ignoré
        enregistrement(40_000L, paquet())
        val sortie = ByteArrayOutputStream()
        val n = DatVersOgg.convertir(ByteArrayInputStream(datte.toByteArray()), sortie)
        assertEquals(2, n)
        val p = pages(sortie.toByteArray())
        assertArrayEquals(tete(), p[0].paquets[0])
        assertEquals(2 * 960L, p.last().granule)
        assertEquals(4, p.last().type)
    }

    @Test
    fun unPaquetTropCourtPourSonTocEstRefuse() {
        val s = ByteArrayOutputStream()
        val e = EcrivainOgg(s, tete(), 1)
        // Code 3 sans son second octet : pas un paquet Opus valable.
        try {
            e.ecrire(byteArrayOf(0x03))
            throw AssertionError("un paquet tronqué devait être refusé")
        } catch (_: IllegalArgumentException) {
            // attendu
        }
    }
}
