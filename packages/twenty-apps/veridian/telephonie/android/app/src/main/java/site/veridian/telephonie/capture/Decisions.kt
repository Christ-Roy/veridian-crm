package site.veridian.telephonie.capture

/**
 * Décisions pures, sans Android ni réseau : testables sur la JVM plus tard, sans téléphone.
 */
object Decisions {
    /** Le démon répond à 'P' par « PONG … » (Wire.java, COMMAND_PING). */
    fun reponseDemon(brut: String?): Boolean = brut?.trimStart()?.startsWith("PONG") == true

    /**
     * Lancer le démon, sauf s'il répond déjà avec le jar qu'on a lancé.
     * [empreinteLancee] : empreinte SHA-256 du jar lancé la dernière fois (null si inconnue).
     */
    fun doitDemarrer(demonRepond: Boolean, empreinteLancee: String?, empreinteJar: String): Boolean =
        !demonRepond || empreinteLancee != empreinteJar

    /** Première colonne de `sha256sum` : 64 hexadécimaux, puis un blanc ou la fin de la ligne. */
    fun sha256Depuis(sortie: String): String? =
        Regex("^([0-9a-fA-F]{64})(\\s|$)").find(sortie.trimStart())?.groupValues?.get(1)?.lowercase()

    /** Le code d'appairage affiché par Android : six chiffres, ni plus ni moins. */
    fun codeValide(saisie: String): Boolean = Regex("[0-9]{6}").matches(saisie.trim())
}
