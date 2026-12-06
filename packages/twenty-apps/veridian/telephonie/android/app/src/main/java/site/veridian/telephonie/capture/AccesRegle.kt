package site.veridian.telephonie.capture

/**
 * La règle d'accès au CRM, en logique pure (testée sur le JVM).
 * - Connexion OAuth uniquement. Le scope demandé : « api » seul : l'app ne lit jamais le profil (`profile` non demandé).
 *   Le scope `api` ouvre les données du workspace selon le rôle attribué à l'application (Twenty, oauth-scopes.ts).
 * - Un appareil configuré avec une clé API (ancien accès) doit se reconnecter : ses appels et SMS attendent, rien n'est perdu.
 */
object AccesRegle {
    const val SCOPE = "api"
    const val ACCES_CLE = "cle"
    const val RECONNEXION_CLE = "Reconnectez-vous avec Twenty : la connexion par clé API n'est plus prise en charge."

    fun doitReconnecter(acces: String): Boolean = acces == ACCES_CLE
}
