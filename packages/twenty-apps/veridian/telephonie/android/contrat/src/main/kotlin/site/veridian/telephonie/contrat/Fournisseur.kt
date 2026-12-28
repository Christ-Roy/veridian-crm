package site.veridian.telephonie.contrat

/**
 * Lecture des messages par `content query` (shell du téléphone). Depuis Android 17, le fournisseur marque `restricted=1` les
 * messages des conversations chiffrées et les cache aux applications (mesuré le 28/12/2026 sur un Pixel 8 Pro : 33 SMS
 * sur 147, 148 MMS et RCS sur 1 026) ; le shell, lui, les voit. Un message à code (`contains_otp`) n'est jamais demandé.
 */
object Fournisseur {
    class Illisible(message: String) : Exception(message)

    private const val VIDE = "No result found."

    val CLES_SMS = listOf("date", "address", "type", "body")
    val CLES_MMS = listOf("_id", "date", "msg_box")
    val CLES_ADRESSE = listOf("type", "address")
    val CLES_PARTIE = listOf("mid", "_id", "ct", "name", "text")

    /** Brouillons (type 3) exclus : rien n'a été envoyé. */
    fun requeteSms(depuisMs: Long) = requete("content://sms", CLES_SMS, "restricted=1 AND contains_otp=0 AND type<>3 AND date>=$depuisMs", "date ASC")
    /** m_type 128 (envoyé) et 132 (reçu) : ni avis de réception, ni notification de MMS. La date des MMS est en secondes. */
    fun requeteMms(depuisMs: Long) = requete("content://mms", CLES_MMS, "restricted=1 AND msg_box IN (1,2) AND m_type IN (128,132) AND date>=${depuisMs / 1000}", "date ASC")
    fun requeteParties(ids: List<Long>) = requete("content://mms/part", CLES_PARTIE, "mid IN (${ids.joinToString(",")})", "_id ASC")
    fun requeteAdresses(ids: List<Long>) = "for i in ${ids.joinToString(" ")}; do echo \"MMS \$i\"; " +
        "content query --uri content://mms/\$i/addr --projection ${CLES_ADRESSE.joinToString(":")}; done; echo FIN"

    private fun requete(uri: String, cles: List<String>, ou: String, tri: String) =
        "content query --uri $uri --projection ${cles.joinToString(":")} --where \"$ou\" --sort \"$tri\""

    /** Android sans cette notion (avant la version 17) : tout est déjà lisible par l'app, il n'y a rien à demander de plus. */
    fun sansRestriction(sortie: String) = sortie.contains("no such column: restricted") || sortie.contains("no such column: contains_otp")

    /** Les lignes, ou [Illisible] : une erreur du fournisseur ou une sortie vide n'est jamais « aucun message ». */
    fun lignes(sortie: String, cles: List<String>): List<Map<String, String?>> {
        if (sortie.trim() == VIDE) return emptyList()
        if (!sortie.startsWith("Row: ")) throw Illisible(sortie.lineSequence().firstOrNull()?.take(120)?.ifEmpty { null } ?: "réponse vide")
        return Contrat.parserContentQuery(sortie, cles)
    }

    /** Les adresses de chaque MMS (type, adresse) ; sans la ligne FIN, la réponse est coupée. */
    fun adresses(sortie: String): Map<Long, List<Pair<String?, String?>>> {
        val propre = sortie.trimEnd()
        if (!propre.endsWith("FIN")) throw Illisible("adresses : réponse coupée")
        return Regex("(?m)^MMS (\\d+)\\n([\\s\\S]*?)(?=^MMS \\d+\\n|^FIN\\s*\\z)").findAll(propre).associate { m ->
            m.groupValues[1].toLong() to lignes(m.groupValues[2], CLES_ADRESSE).map { it["type"] to it["address"] }
        }
    }
}
