package site.veridian.telephonie.contrat

/**
 * Ce qui part au CRM, selon deux choix (Robert, 25/11 puis 28/12/2026) : quels appels ([Appels]) et de qui ([Mode]).
 * Ce qui ne part pas reste sur le téléphone, rien n'est jeté : quand le numéro apparaît sur une personne
 * (Base.oublierNumeros) ou quand le réglage change, l'app relit le téléphone et envoie ce qui manquait. Un numéro porté
 * par deux personnes est « inconnu » : l'index l'écarte, on ne rattache jamais au hasard.
 */
object Retenue {
    enum class Mode(val valeur: String, val libelle: String) {
        FICHE("fiche", "Seulement les personnes du CRM, plus une ligne pour les appels inconnus"),
        RIEN("rien", "Seulement les personnes du CRM"),
        TOUT("tout", "Tout le monde, même les numéros inconnus");

        companion object {
            fun exact(v: String?) = entries.firstOrNull { it.valeur == v }
            fun de(v: String?) = exact(v) ?: FICHE
        }
    }

    /** Le sens des appels. Un message vocal, un appel manqué ou rejeté est un appel entrant. Les SMS n'en dépendent pas. */
    enum class Appels(val valeur: String, val libelle: String) {
        TOUS("tous", "Appels entrants et sortants"),
        SORTANTS("sortants", "Appels sortants uniquement");

        companion object {
            fun exact(v: String?) = entries.firstOrNull { it.valeur == v }
            fun de(v: String?) = exact(v) ?: TOUS
        }
    }

    /** Ce que la ligne d'un appel inconnu ne montre pas : ni nom, ni audio, ni texte, ni ce qui les décrit. */
    val CONTENU = setOf("nomSurTelephone", "transcription", "sourceTranscription", "moteurTranscription", "_fichiers", "_remplace")

    /** [retenus] : gardés sur le téléphone, [horsSens] compris (appels non sortants quand seuls les sortants partent). */
    data class Tri(val envoyes: List<Map<String, Any?>>, val retenus: List<Map<String, Any?>>, val reduits: Int, val horsSens: Int = 0)

    fun connu(voulu: Map<String, Any?>, index: Map<String, String>): Boolean =
        (voulu["_e164"] as String?).let { !it.isNullOrEmpty() && index.containsKey(it) }

    fun trier(pluriel: String, voulus: List<Map<String, Any?>>, index: Map<String, String>, mode: Mode, appels: Appels = Appels.TOUS): Tri {
        val (gardes, horsSens) = if (pluriel == "appels" && appels == Appels.SORTANTS) voulus.partition { it["direction"] == "SORTANT" }
            else voulus to emptyList()
        if (mode == Mode.TOUT) return Tri(gardes, horsSens, 0, horsSens.size)
        val (connus, inconnus) = gardes.partition { connu(it, index) }
        if (mode == Mode.RIEN || pluriel != "appels") return Tri(connus, inconnus + horsSens, 0, horsSens.size)
        val lignes = inconnus.map { v -> v.filterKeys { it !in CONTENU } }
        return Tri(connus + lignes, horsSens, lignes.size, horsSens.size)
    }
}
