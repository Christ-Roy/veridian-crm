package site.veridian.telephonie.contrat

/**
 * Le réglage posé dans le CRM pour tous les téléphones de l'espace (objet `reglageTelephonie`, plugin Téléphonie 0.4.1).
 * Chaque champ rempli l'emporte sur le choix fait sur le téléphone ; un champ vide laisse le choix au téléphone.
 */
data class ReglageEspace(val appels: Retenue.Appels? = null, val inconnus: Retenue.Mode? = null, val conversationsChiffrees: Boolean? = null) {
    val vide get() = appels == null && inconnus == null && conversationsChiffrees == null

    /** Une ligne lisible pour la notification et le journal. */
    fun libelle(): String = listOfNotNull(appels?.libelle, inconnus?.libelle,
        conversationsChiffrees?.let { if (it) "Conversations chiffrées comprises" else "Sans les conversations chiffrées" }).joinToString(" · ")

    companion object {
        const val PLURIEL = "reglagesTelephonie"
        /** Le plus ancien d'abord : si deux réglages existent, tous les téléphones suivent le même. */
        const val CHEMIN = "/rest/$PLURIEL?limit=1&depth=0&order_by=createdAt%5BAscNullsLast%5D"

        private val APPELS = mapOf("ENTRANTS_ET_SORTANTS" to Retenue.Appels.TOUS, "SORTANTS" to Retenue.Appels.SORTANTS)
        private val PERSONNES = mapOf("CRM" to Retenue.Mode.RIEN, "CRM_ET_LIGNE" to Retenue.Mode.FICHE, "TOUT_LE_MONDE" to Retenue.Mode.TOUT)
        private val CONVERSATIONS = mapOf("OUI" to true, "NON" to false)

        /** Une valeur inconnue (version plus récente du plugin) vaut « non réglé », jamais une supposition. */
        fun de(records: List<Map<String, Any?>>): ReglageEspace = records.firstOrNull()?.let {
            ReglageEspace(APPELS[it["appels"]], PERSONNES[it["personnes"]], CONVERSATIONS[it["conversationsChiffrees"]])
        } ?: ReglageEspace()

        /** L'objet n'existe pas dans ce CRM (plugin absent ou d'avant 0.4.1), ou ce téléphone n'a pas le droit de le lire. Une
         *  page web (404 du frontal pendant une panne, refus d'un pare-feu) ne dit rien : le dernier réglage lu reste. */
        fun absent(code: Int?, corps: String): Boolean = !corps.trimStart().startsWith("<") &&
            ((code == 403 && corps.isNotBlank()) || (code == 400 && corps.contains(PLURIEL)))
    }
}
