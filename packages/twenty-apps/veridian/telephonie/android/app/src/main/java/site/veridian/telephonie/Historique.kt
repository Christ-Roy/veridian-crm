package site.veridian.telephonie

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * L'écran « Appels enregistrés », en logique pure (testée sur le JVM) : chaque appel décroché du journal, avec son
 * enregistrement s'il existe, groupé par jour. Un appel décroché sans fichier est montré comme tel : jamais d'absence
 * silencieuse. Les appels d'avant le tout premier enregistrement ne sont pas comptés comme perdus.
 */
object Historique {
    enum class Sens { ENTRANT, SORTANT }

    data class Appel(val ms: Long, val numero: String?, val nom: String?, val dureeS: Int, val sens: Sens)

    data class Fichier(val debutMs: Long, val sens: Sens, val chemin: String, val octets: Long)

    enum class Statut { ENREGISTRE, NON_ENREGISTRE, AVANT_ENREGISTREMENT, EFFACE }

    data class Ligne(
        val ms: Long,
        val titre: String,
        val numero: String?,
        val sens: Sens,
        val dureeS: Int,
        val fichier: Fichier?,
        val statut: Statut,
        val texte: Texte = Texte.AUCUN,
    )

    /** La transcription d'un appel : [contenu] sans ses repères de temps, ou [enPreparation] quand elle va se faire. */
    data class Texte(val contenu: String, val enPreparation: Boolean = false) {
        companion object { val AUCUN = Texte("") }
    }

    private val REPERE = Regex("^\\[ *(\\d+)(?:\\.\\d+)?- *\\d+(?:\\.\\d+)?\\] *")

    /** « [ 65.0- 68.2] Bonjour » → « 1:05  Bonjour » : un repère lisible, pour retrouver le passage dans le lecteur. */
    fun lisible(brut: String): String = brut.lines().joinToString("\n") { l ->
        REPERE.find(l)?.let { "${chrono(it.groupValues[1].toInt() * 1000)}  ${l.substring(it.range.last + 1)}" } ?: l
    }.trim()

    /** Les premiers mots, sur la ligne de l'appel : sans repères, sans retours à la ligne. */
    fun extrait(brut: String, longueur: Int = 160): String {
        val t = brut.lines().joinToString(" ") { it.replace(REPERE, "") }.split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ")
        return if (t.length <= longueur) t else t.take(longueur - 1).trimEnd() + "…"
    }

    /** Ce que l'écran dit sous un appel enregistré. */
    fun sousTitre(l: Ligne): String? = when {
        l.fichier == null -> null
        l.texte.contenu.isNotBlank() -> extrait(l.texte.contenu)
        l.texte.enPreparation -> "Texte en préparation"
        else -> "Pas de texte pour cet appel"
    }

    data class Jour(val libelle: String, val lignes: List<Ligne>)

    enum class Filtre { TOUS, ENREGISTRES, NON_ENREGISTRES }

    const val TOLERANCE_MS = 90_000L

    /**
     * Rattache chaque fichier à l'appel décroché le plus proche (même sens d'abord, puis n'importe lequel, à 90 s),
     * comme le contrat d'envoi. Un fichier resté seul devient sa propre ligne, « numéro inconnu ».
     */
    fun lignes(appels: List<Appel>, fichiers: List<Fichier>, nomDe: (String?) -> String = { it ?: "Numéro masqué" }): List<Ligne> {
        val decroches = appels.filter { it.dureeS > 0 }.sortedByDescending { it.ms }
        val pris = HashMap<Appel, Fichier>()
        val restants = fichiers.sortedBy { it.debutMs }.toMutableList()
        for (memeSens in listOf(true, false)) {
            val it = restants.iterator()
            while (it.hasNext()) {
                val f = it.next()
                val cible = decroches.filter { a -> a !in pris && (!memeSens || a.sens == f.sens) &&
                    kotlin.math.abs(a.ms - f.debutMs) <= TOLERANCE_MS }
                    .minByOrNull { a -> kotlin.math.abs(a.ms - f.debutMs) } ?: continue
                pris[cible] = f
                it.remove()
            }
        }
        val premier = fichiers.minOfOrNull { it.debutMs }
        val depuisAppels = decroches.map { a ->
            val f = pris[a]
            Ligne(a.ms, a.nom?.takeIf { it.isNotBlank() } ?: nomDe(a.numero), a.numero, a.sens, a.dureeS, f, when {
                f != null -> Statut.ENREGISTRE
                premier != null && a.ms >= premier - TOLERANCE_MS -> Statut.NON_ENREGISTRE
                else -> Statut.AVANT_ENREGISTREMENT
            })
        }
        val orphelins = restants.map { f -> Ligne(f.debutMs, "Numéro inconnu", null, f.sens, 0, f, Statut.ENREGISTRE) }
        return (depuisAppels + orphelins).sortedByDescending { it.ms }
    }

    /** Un appel dont l'enregistrement a été effacé à la demande n'est pas un appel perdu. */
    fun marquerEffaces(lignes: List<Ligne>, debuts: List<Long>): List<Ligne> = if (debuts.isEmpty()) lignes else lignes.map { l ->
        if (l.fichier == null && debuts.any { kotlin.math.abs(it - l.ms) <= TOLERANCE_MS }) l.copy(statut = Statut.EFFACE) else l
    }

    /** Recherche (nom, mots de la transcription ou chiffres du numéro, sans tenir compte des espaces ni des accents) puis filtre. */
    fun filtrer(lignes: List<Ligne>, requete: String, filtre: Filtre): List<Ligne> {
        val q = sansAccents(requete.trim().lowercase())
        val chiffres = q.filter { it.isDigit() }
        return lignes.filter { l ->
            when (filtre) {
                Filtre.TOUS -> l.statut != Statut.AVANT_ENREGISTREMENT
                Filtre.ENREGISTRES -> l.statut == Statut.ENREGISTRE
                Filtre.NON_ENREGISTRES -> l.statut == Statut.NON_ENREGISTRE
            }
        }.filter { l ->
            q.isEmpty() || sansAccents(l.titre.lowercase()).contains(q) ||
                (q.length >= 3 && sansAccents(extrait(l.texte.contenu, Int.MAX_VALUE).lowercase()).contains(q)) ||
                (chiffres.length >= 2 && numeroContient(l.numero, chiffres))
        }
    }

    /** « 0612 » trouve « +33 6 12 34 56 78 » : on compare aussi la forme nationale. */
    private fun numeroContient(numero: String?, chiffres: String): Boolean {
        val n = numero?.filter { it.isDigit() } ?: return false
        val national = if (n.startsWith("33") && n.length == 11) "0" + n.drop(2) else n
        return n.contains(chiffres) || national.contains(chiffres)
    }

    private fun sansAccents(s: String) =
        java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")

    fun parJour(lignes: List<Ligne>, maintenant: Long, zone: ZoneId): List<Jour> {
        val aujourdhui = Instant.ofEpochMilli(maintenant).atZone(zone).toLocalDate()
        return lignes.groupBy { Instant.ofEpochMilli(it.ms).atZone(zone).toLocalDate() }
            .toSortedMap(compareByDescending { it })
            .map { (date, l) -> Jour(libelleJour(date, aujourdhui), l) }
    }

    private val JOUR = DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.FRENCH)
    private val JOUR_ANNEE = DateTimeFormatter.ofPattern("EEEE d MMMM yyyy", Locale.FRENCH)

    fun libelleJour(date: LocalDate, aujourdhui: LocalDate): String = when (date) {
        aujourdhui -> "Aujourd'hui"
        aujourdhui.minusDays(1) -> "Hier"
        else -> (if (date.year == aujourdhui.year) JOUR else JOUR_ANNEE).format(date).replaceFirstChar { it.uppercase() }
    }

    /** « 4 s », « 1 min 05 », « 1 h 02 min ». */
    fun duree(s: Int): String = when {
        s < 60 -> "$s s"
        s < 3600 -> "${s / 60} min %02d".format(s % 60)
        else -> "${s / 3600} h %02d min".format((s % 3600) / 60)
    }

    /** Position de lecture : « 0:07 », « 12:34 », « 1:02:03 ». */
    fun chrono(ms: Int): String {
        val s = ms / 1000
        return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, (s % 3600) / 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
    }

    /** Résumé en tête d'écran : « 82 enregistrements, 139 Mo · 2 appels non enregistrés ». */
    fun resume(lignes: List<Ligne>): String {
        val enr = lignes.filter { it.statut == Statut.ENREGISTRE }
        val perdus = lignes.count { it.statut == Statut.NON_ENREGISTRE }
        val mo = enr.sumOf { it.fichier?.octets ?: 0L } / 1_000_000.0
        val taille = if (mo >= 1) "%.0f Mo".format(Locale.FRENCH, mo) else "%.1f Mo".format(Locale.FRENCH, mo)
        val base = "${enr.size} enregistrement${if (enr.size > 1) "s" else ""}, $taille"
        return if (perdus == 0) base else "$base · $perdus appel${if (perdus > 1) "s" else ""} non enregistré${if (perdus > 1) "s" else ""}"
    }

    /** Vitesses de lecture proposées, dans l'ordre du bouton. */
    val VITESSES = listOf(1f, 1.25f, 1.5f, 2f)

    fun vitesseSuivante(v: Float): Float = VITESSES[(VITESSES.indexOf(v).coerceAtLeast(0) + 1) % VITESSES.size]

    fun libelleVitesse(v: Float): String = (if (v == v.toInt().toFloat()) v.toInt().toString() else v.toString().replace('.', ',')) + "×"
}
