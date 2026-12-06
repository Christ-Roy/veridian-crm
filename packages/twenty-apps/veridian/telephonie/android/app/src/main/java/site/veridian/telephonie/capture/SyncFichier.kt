package site.veridian.telephonie.capture

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Le protocole `sync:` d'adb (celui d'`adb push`) : écrit un fichier sur le téléphone sans passer par une ligne de
 * commande ni par l'entrée standard du shell. Sert à déposer le jeton du démon dans un fichier privé.
 */
internal object SyncFichier {
    /** Fichier régulier, mode 0600 : seul le uid shell le lit. */
    const val MODE_PRIVE = 0x8000 or 0x180

    fun envoi(chemin: String, donnees: ByteArray): ByteArray {
        val sortie = ByteArrayOutputStream()
        val spec = "$chemin,$MODE_PRIVE".toByteArray(Charsets.UTF_8)
        entete(sortie, "SEND", spec.size)
        sortie.write(spec)
        entete(sortie, "DATA", donnees.size)
        sortie.write(donnees)
        entete(sortie, "DONE", (System.currentTimeMillis() / 1000).toInt())
        return sortie.toByteArray()
    }

    /** Réponse d'adbd : « OKAY » suivi d'un zéro sur 4 octets. « FAIL » est un refus. */
    fun reussi(reponse: ByteArray): Boolean =
        reponse.size >= 4 && String(reponse, 0, 4, Charsets.US_ASCII) == "OKAY"

    private fun entete(sortie: ByteArrayOutputStream, code: String, valeur: Int) {
        val tete = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
        tete.put(code.toByteArray(Charsets.US_ASCII)).putInt(valeur)
        sortie.write(tete.array())
    }
}
