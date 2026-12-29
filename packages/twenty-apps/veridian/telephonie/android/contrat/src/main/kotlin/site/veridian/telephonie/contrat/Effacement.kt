package site.veridian.telephonie.contrat

import java.security.MessageDigest
import java.time.Instant

/**
 * Effacer l'enregistrement d'un appel (RGPD, 28/12/2026) : le son et le texte quittent la fiche du CRM, la fiche garde la
 * date, la durée et la personne. Une [Demande] ne porte ni numéro ni texte : une date, un sens, l'empreinte du texte.
 */
object Effacement {
    data class Demande(val stem: String, val crm: String, val le: Long, val empreinte: String? = null)

    /** Le fichier et la fiche d'un même appel sont à moins de 3 minutes l'un de l'autre. */
    const val FENETRE_MS = 180_000L
    /** Un envoi déjà parti peut encore se poser sur la fiche : la demande y repasse pendant ce temps. */
    const val GARDE_MS = 600_000L

    fun empreinte(texte: String?): String? = texte?.let { Contrat.pyStrip(it) }?.takeIf { it.isNotEmpty() }?.let { t ->
        MessageDigest.getInstance("SHA-256").digest(t.toByteArray()).joinToString("") { "%02x".format(it) }
    }

    fun filtre(d: Demande, appareil: String): String? {
        val (debut, _) = Contrat.lireNomJemrec(d.stem) ?: return null
        return "and(appareil[eq]:$appareil,debutLe[gte]:\"${Instant.ofEpochMilli(debut - FENETRE_MS)}\"," +
            "debutLe[lte]:\"${Instant.ofEpochMilli(debut + FENETRE_MS)}\")"
    }

    @Suppress("UNCHECKED_CAST")
    private fun fichiers(fiche: Map<String, Any?>) = (fiche["enregistrement"] as? List<Map<String, Any?>>) ?: emptyList()
    private fun porte(f: Map<String, Any?>, stem: String) = (f["label"] as? String)?.substringBeforeLast('.') == stem

    /**
     * Ce qu'il faut retirer, par identifiant de fiche : seulement les fiches qui portent CE fichier ou CE texte. Un autre
     * appel de la même minute n'est jamais touché.
     */
    fun retraits(d: Demande, fiches: List<Map<String, Any?>>): Map<String, Map<String, Any?>> = fiches.mapNotNull { fiche ->
        val id = fiche["id"] as? String ?: return@mapNotNull null
        val leFichier = fichiers(fiche).any { porte(it, d.stem) }
        val leTexte = d.empreinte != null && empreinte(fiche["transcription"] as? String) == d.empreinte
        if (!leFichier && !leTexte) return@mapNotNull null
        val champs = LinkedHashMap<String, Any?>()
        if (leFichier) champs["enregistrement"] = fichiers(fiche).filterNot { porte(it, d.stem) }
            .map { mapOf("fileId" to it["fileId"], "label" to it["label"]) }
        if (!(fiche["transcription"] as? String).isNullOrEmpty()) {
            champs["transcription"] = ""; champs["moteurTranscription"] = ""; champs["sourceTranscription"] = null
        }
        id to champs
    }.toMap()

    /** Rien à retirer dans une fiche lue, et plus aucun envoi en vol : la demande est finie. */
    fun finie(d: Demande, maintenant: Long, reste: Boolean) = !reste && maintenant - d.le > GARDE_MS
}
