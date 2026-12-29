package site.veridian.telephonie.contrat

import java.math.BigDecimal
import java.math.MathContext
import java.math.RoundingMode
import java.text.Normalizer

/**
 * Découpe et mise en forme de la transcription, portées de `telephone.py` : tronçons coupés au milieu d'un
 * silence (`troncons`), silences comme `ffmpeg silencedetect=noise=-35dB:d=0.3` sur du PCM 16 bits mono à
 * 16 kHz (`silences`), jetons Parakeet remis en lignes « [  0.0-  2.0] texte » (`lignesDepuisJetons`).
 */
object Decoupe {
    const val AUCUNE_PAROLE = "(aucune parole détectée)"

    /** Un jeton de Parakeet : début et fin en secondes, texte SentencePiece (« ▁ » = début de mot). */
    data class Jeton(val debut: Double, val fin: Double, val texte: String, val debutMot: Boolean)

    private const val FINS_DE_PHRASE = ".?!…"

    fun lignesDepuisJetons(jetons: List<Jeton>, decalage: Double = 0.0, phraseMinS: Double = 2.0, silenceS: Double = 1.2,
                           ligneMaxS: Double = 12.0, aPartirDe: Double? = null): List<String> {
        class Mot(val debut: Double, var fin: Double, var texte: String)
        var mots = mutableListOf<Mot>()
        for (j in jetons) {
            if (j.debutMot || mots.isEmpty()) mots += Mot(j.debut, j.fin, j.texte.replace("▁", ""))
            else { mots.last().fin = maxOf(mots.last().fin, j.fin); mots.last().texte += j.texte }
        }
        if (aPartirDe != null) mots = mots.filter { it.debut + decalage >= aPartirDe - 0.05 }.toMutableList()
        val lignes = mutableListOf<String>()
        var courante = mutableListOf<Mot>()
        for ((i, mot) in mots.withIndex()) {
            if (mot.texte.isEmpty()) continue
            courante += mot
            val suivant = if (i + 1 < mots.size) mots[i + 1].debut else null
            val duree = mot.fin - courante[0].debut
            val dernier = mot.texte.codePointBefore(mot.texte.length)
            if (suivant == null || (FINS_DE_PHRASE.codePoints().anyMatch { it == dernier } && duree >= phraseMinS) ||
                suivant - mot.fin > silenceS || duree >= ligneMaxS) {
                lignes += "[${Contrat.pyFormat(courante[0].debut + decalage, 1, 5)}-" +
                    "${Contrat.pyFormat(maxOf(mot.fin, courante[0].debut) + decalage, 1, 5)}] " +
                    courante.joinToString(" ") { it.texte }
                courante = mutableListOf()
            }
        }
        return lignes
    }

    /** [(début, fin)] d'environ `cible` secondes, coupés au milieu du silence le plus proche (à ±marge), sinon net. */
    fun troncons(duree: Double, silences: List<Pair<Double, Double>>, cible: Double = 90.0, marge: Double = 30.0): List<Pair<Double, Double>> {
        val coupes = mutableListOf(0.0)
        while (duree - coupes.last() > cible + marge / 2) {
            val voulu = coupes.last() + cible
            val milieux = silences.map { (a, b) -> (a + b) / 2 }.filter { voulu - marge <= it && it <= voulu + marge }
            coupes += if (milieux.isNotEmpty()) milieux.minBy { Math.abs(it - voulu) } else voulu
        }
        coupes += duree
        return coupes.zipWithNext().filter { (a, b) -> b - a > 0.05 }.map { (a, b) -> Contrat.pyRound(a, 2) to Contrat.pyRound(b, 2) }
    }

    /** Valeur imprimée par ffmpeg (`%.6g` de ts × base de temps, multiplication comme `av_q2d(tb) * ts`), relue par le Python. */
    internal fun g6(x: Double): Double = if (x == 0.0) 0.0 else BigDecimal(x).round(MathContext(6, RoundingMode.HALF_EVEN)).toDouble()

    /**
     * `silencedetect=noise=-35dB:d=0.3` sur du PCM 16 bits mono : un échantillon est muet si |x| < 582
     * (0,01778 × 32767 tronqué, comme ffmpeg) ; le silence est noté dès 0,3 s de muets, de son premier
     * échantillon au premier échantillon parlé (ou à la fin du flux).
     */
    fun silences(pcm: ShortArray, taux: Int = 16_000, bruitDb: Double = -35.0, dureeS: Double = 0.3): List<Pair<Double, Double>> =
        DetecteurSilences(taux, bruitDb, dureeS).apply { pousser(pcm, pcm.size) }.finir()

    /** `silences` en flux, bloc par bloc : la mémoire ne dépend pas de la durée de l'appel (1 h 42 faisait
     *  OutOfMemoryError le 12/11 quand tout l'audio était chargé). Mêmes bornes, échantillon pour échantillon. */
    class DetecteurSilences(private val taux: Int = 16_000, bruitDb: Double = -35.0, dureeS: Double = 0.3) {
        private val bruit = (Math.pow(10.0, bruitDb / 20) * Short.MAX_VALUE).toInt().toShort()
        private val notifier = Math.round(dureeS * taux)
        private val bornes = mutableListOf<Pair<Double, Double>>()
        private var muets = 0L
        private var debut: Long = Long.MIN_VALUE
        private var i = 0L

        fun pousser(bloc: ShortArray, n: Int) {
            for (j in 0 until n) {
                val x = bloc[j]
                if (x < bruit && x > -bruit) {
                    if (debut == Long.MIN_VALUE) {
                        muets++
                        if (muets >= notifier) debut = i + 1 - notifier
                    }
                } else {
                    if (debut != Long.MIN_VALUE) bornes += maxOf(0.0, g6(debut * (1.0 / taux))) to g6(i * (1.0 / taux))
                    muets = 0
                    debut = Long.MIN_VALUE
                }
                i++
            }
        }

        fun finir(): List<Pair<Double, Double>> {
            if (debut != Long.MIN_VALUE) bornes += maxOf(0.0, g6(debut * (1.0 / taux))) to g6(i * (1.0 / taux))
            debut = Long.MIN_VALUE
            return bornes
        }
    }

    private val MOTS_ANGLAIS = ("the and you that is it to of what this have are we do not but so my for with they yeah okay was be at just know " +
        "like can your if there about think right well go in").split(' ').toSet()
    private val MOTS_FRANCAIS = ("je tu il elle on est pas que les des une un la le et ca vous nous qui oui mais alors donc c ce de du au ouais " +
        "pour dans avec bah y a ai as j d l qu").split(' ').toSet()

    /** Mots sans accents ni ponctuation, bornes de temps « [0.0-1.2] » retirées. */
    fun mots(texte: String): List<String> =
        Regex("[a-z0-9]+").findAll(Normalizer.normalize(texte.replace(Regex("\\[[^\\]]*\\]"), " ").lowercase(), Normalizer.Form.NFD)
            .replace(Regex("\\p{Mn}+"), "")).map { it.value }.toList()

    fun estAnglais(texte: String): Boolean {
        val m = mots(texte)
        val anglais = m.count { it in MOTS_ANGLAIS }
        return m.size >= 3 && anglais >= 2 && anglais > m.count { it in MOTS_FRANCAIS }
    }

    /** Mots des lignes en anglais. Jugé ligne par ligne : une phrase isolée dans un tronçon français passait (29/12/2026, 29 lignes
     *  sur 438 d'un appel ; le même contrôle n'en voit aucune sur 1 662 lignes de Whisper). */
    fun motsAnglais(lignes: List<String>): Int = lignes.filter { estAnglais(it) }.sumOf { mots(it).size }

    /**
     * Le modèle a décroché sur ce tronçon : une phrase en anglais, ou moins d'un mot par seconde parlée.
     * Mesuré le 29/12/2026 sur six appels réels, contre Whisper : 32 tronçons sur 162 en anglais et 49 % d'écart ; refaits en
     * morceaux de 10 s, 0 en anglais et 33 %. Tout découper en 10 s fait moins bien (43 %) : seuls les douteux sont refaits.
     */
    fun douteux(lignes: List<String>, dureeParleeS: Double): Boolean =
        motsAnglais(lignes) > 0 || (dureeParleeS > 5 && lignes.sumOf { mots(it).size } < dureeParleeS)

    /** La reprise remplace le premier texte si elle retire l'essentiel de l'anglais sans perdre la moitié des mots ou, sans anglais
     *  au départ, si elle entend plus de mots. Un appel tenu en anglais garde donc son texte d'origine, mieux découpé. */
    fun meilleure(avant: List<String>, reprise: List<String>): Boolean {
        val total = { l: List<String> -> l.sumOf { mots(it).size } }
        val anglais = motsAnglais(avant)
        return if (anglais > 0) motsAnglais(reprise) * 2 < anglais && total(reprise) * 2 >= total(avant)
        else motsAnglais(reprise) == 0 && total(reprise) > total(avant)
    }

    const val MAL_COMPRIS = "(passage mal compris)"

    /**
     * L'anglais qui résiste aux reprises n'a pas été dit : la ligne garde sa place dans l'appel, sans le faux texte (parente,
     * 29/12/2026). Un appel tenu pour moitié au moins en anglais est un vrai appel en anglais : rien n'y change.
     */
    fun signalerFauxAnglais(lignes: List<String>): List<String> =
        if (motsAnglais(lignes) * 2 >= lignes.sumOf { mots(it).size }) lignes
        else lignes.map { l -> if (estAnglais(l)) (Regex("^\\[[^\\]]*\\]").find(l)?.value?.plus(" ") ?: "") + MAL_COMPRIS else l }

    /** Tailles de reprise, essayées dans l'ordre tant qu'il reste de l'anglais : (durée visée, marge), en secondes. */
    val REPRISES = listOf(10.0 to 3.0, 15.0 to 4.0, 7.0 to 2.0)

    /** Secondes parlées d'un tronçon de [duree] s, silences retirés. */
    fun parlees(duree: Double, silences: List<Pair<Double, Double>>): Double =
        duree - silences.sumOf { (a, b) -> maxOf(0.0, minOf(b, duree) - maxOf(a, 0.0)) }

    /** `{x:g}` de Python pour une durée de réglage (30 → « 30 », 7.5 → « 7.5 »). */
    fun g(x: Double): String = if (x == Math.floor(x)) x.toLong().toString() else BigDecimal(x).round(MathContext(6)).stripTrailingZeros().toPlainString()

    /** « parakeet-tdt-0.6b-v3-q8_0 » depuis « ggml-parakeet-tdt-0.6b-v3-q8_0.bin ». */
    fun idModele(moteur: String, nomFichier: String): String {
        val nom = nomFichier.removePrefix("ggml-").removeSuffix(".bin")
        return if (nom.startsWith(moteur)) nom else "$moteur-$nom"
    }

    /** Ce qui a produit une transcription, assez précis pour cibler et refaire celles-là. */
    fun recette(idModele: String, outil: String, tronconS: Double, chevauchementS: Double): String {
        val texte = "$idModele · $outil · tronçons ${g(tronconS)} s"
        return texte + if (chevauchementS != 0.0) " · chevauchement ${g(chevauchementS)} s" else ""
    }
}
