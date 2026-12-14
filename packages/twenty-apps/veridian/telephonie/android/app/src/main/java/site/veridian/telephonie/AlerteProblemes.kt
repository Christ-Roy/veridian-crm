package site.veridian.telephonie

/**
 * L'alerte « problèmes à régler » sonne une fois par problème, puis reste jusqu'à ce que la personne la balaie.
 * Robert, 14/12/2026 : l'alerte sonnait à chaque vérification de l'enregistreur (toutes les quelques minutes).
 * Pure : aucun téléphone requis, testée par AlerteProblemesTest.
 */
object AlerteProblemes {
    enum class Action { RIEN, EFFACER, SONNER }

    data class Decision(val action: Action, val dejaSignales: Set<String>)

    /**
     * `problemes` : les titres des problèmes actuels. `dejaSignales` : ceux qui ont déjà sonné depuis que tout allait bien.
     * Sonne seulement pour un problème jamais signalé ; tout réglé efface l'alerte et oublie l'historique.
     */
    fun decider(problemes: List<String>, dejaSignales: Set<String>): Decision {
        if (problemes.isEmpty()) return Decision(if (dejaSignales.isEmpty()) Action.RIEN else Action.EFFACER, emptySet())
        val nouveaux = problemes.filterNot { it in dejaSignales }
        if (nouveaux.isEmpty()) return Decision(Action.RIEN, dejaSignales)
        return Decision(Action.SONNER, dejaSignales + nouveaux)
    }
}
