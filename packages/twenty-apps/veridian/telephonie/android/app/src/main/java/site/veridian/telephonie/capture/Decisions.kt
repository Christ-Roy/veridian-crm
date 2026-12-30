package site.veridian.telephonie.capture

/**
 * Décisions pures, sans Android ni réseau : testables sur la JVM plus tard, sans téléphone.
 */
object Decisions {
    /** Silence après un refus d'Android : sa question ne se repose pas à chaque essai. */
    const val SILENCE_MS = 6 * 3_600_000L

    fun peutReposerLaQuestion(refuseLe: Long, maintenant: Long): Boolean =
        refuseLe == 0L || maintenant - refuseLe >= SILENCE_MS || maintenant < refuseLe

    /** Le démon répond à 'P' par « PONG … » (Wire.java, COMMAND_PING). */
    fun reponseDemon(brut: String?): Boolean = brut?.trimStart()?.startsWith("PONG") == true

    /**
     * Lancer le démon, sauf s'il répond déjà avec le jar qu'on a lancé.
     * [empreinteLancee] : empreinte SHA-256 du jar lancé la dernière fois (null si inconnue).
     */
    fun doitDemarrer(demonRepond: Boolean, empreinteLancee: String?, empreinteJar: String): Boolean =
        !demonRepond || empreinteLancee != empreinteJar

    /** La surveillance ne relance que si le démon ne répond pas : un démon vivant n'est jamais relancé. */
    fun doitRelancer(demonRepond: Boolean): Boolean = !demonRepond

    /** Un lancement n'est confirmé que si un processus NEUF tient le port (le démon déjà en place ne compte pas). */
    fun lancementConfirme(avant: Set<Int>, apres: Set<Int>): Boolean = apres.any { it !in avant }

    /** Première colonne de `sha256sum` : 64 hexadécimaux, puis un blanc ou la fin de la ligne. */
    fun sha256Depuis(sortie: String): String? =
        Regex("^([0-9a-fA-F]{64})(\\s|$)").find(sortie.trimStart())?.groupValues?.get(1)?.lowercase()

    /** Le code d'appairage affiché par Android : six chiffres, ni plus ni moins. */
    fun codeValide(saisie: String): Boolean = Regex("[0-9]{6}").matches(saisie.trim())

    /** Une adresse IPv4 en quatre nombres de 0 à 255, sans zéro en tête (ambigu : 010 n'est pas 10 pour tout le monde). */
    fun ipv4Valide(saisie: String): Boolean {
        val morceaux = saisie.trim().split('.')
        return morceaux.size == 4 && morceaux.all { m ->
            Regex("0|[1-9][0-9]{0,2}").matches(m) && m.toInt() <= 255
        }
    }

    /** Un port TCP : un nombre de 1 à 65535, sans zéro en tête. */
    fun portValide(saisie: String): Boolean {
        val texte = saisie.trim()
        return Regex("[1-9][0-9]{0,4}").matches(texte) && texte.toInt() in 1..65535
    }
}
