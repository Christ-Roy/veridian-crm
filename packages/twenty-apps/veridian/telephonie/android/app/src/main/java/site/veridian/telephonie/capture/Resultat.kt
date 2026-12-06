package site.veridian.telephonie.capture

/**
 * Trois états, jamais deux (CLAUDE.md, §5 : « une sortie vide n'est jamais une preuve ») :
 *  - [Ok] : mesuré, c'est vrai ;
 *  - [Echec] : une cause connue, et l'utilisateur sait quel geste faire ;
 *  - [NonAbouti] : rien n'a pu être mesuré (adb injoignable, délai dépassé) : à refaire, pas à conclure.
 */
sealed interface Resultat {
    data object Ok : Resultat
    data class Echec(val raison: String) : Resultat
    data class NonAbouti(val raison: String) : Resultat
}
