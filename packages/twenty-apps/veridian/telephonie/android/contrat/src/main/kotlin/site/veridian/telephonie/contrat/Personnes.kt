package site.veridian.telephonie.contrat

/**
 * L'index des numéros du CRM, tenu à jour avec les seules fiches modifiées depuis la dernière lecture. Le 28/12/2026, des
 * fiches créées à 19 h 14 n'étaient toujours pas prises à 20 h : l'index ne se relisait en entier (5 s, 1 680 numéros) qu'à
 * l'événement suivant.
 */
object Personnes {
    /** [relireTout] : un numéro est (ou devient) partagé entre deux personnes, seule la liste entière peut trancher. */
    data class Suite(val index: Map<String, String>, val apparus: Set<String>, val relireTout: Boolean)

    fun appliquer(index: Map<String, String>, ambigus: Set<String>, modifiees: List<Map<String, Any?>>): Suite {
        val neuf = LinkedHashMap(index)
        val apparus = linkedSetOf<String>()
        for (p in modifiees) {
            val id = p["id"] as String
            val numeros = Contrat.numerosPersonne(p)
            if (numeros.any { it in ambigus || (neuf[it] ?: id) != id }) return Suite(index, emptySet(), true)
            neuf.entries.removeAll { it.value == id && it.key !in numeros }
            for (n in numeros) if (neuf.put(n, id) == null && n !in index) apparus += n
        }
        return Suite(neuf, apparus, false)
    }

    /** Le plus récent `updatedAt` vu, à l'heure du CRM (jamais celle du téléphone). */
    fun dernier(personnes: List<Map<String, Any?>>, avant: String? = null): String? =
        (personnes.mapNotNull { it["updatedAt"] as? String } + listOfNotNull(avant)).maxByOrNull { java.time.Instant.parse(it) }

    /** Une seconde de recouvrement : deux fiches écrites dans la même milliseconde ne se perdent pas. */
    fun filtreDepuis(dernier: String): String = "updatedAt[gte]:\"${java.time.Instant.parse(dernier).minusSeconds(1)}\""
}
