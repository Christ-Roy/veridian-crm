package site.veridian.telephonie.capture

import org.junit.Test

/**
 * libadb (PairingConnectionCtx, SslUtils) appelle Conscrypt.exportKeyingMaterial : la dépendance
 * org.conscrypt:conscrypt-android doit être sur le classpath de production. Le test échoue si elle manque.
 * Chargement sans initialisation : la bibliothèque native n'est pas disponible sur la JVM.
 * Ce que ce test ne prouve pas : l'appel réel sur un téléphone ou un émulateur (à faire, non fait ici).
 */
class ConscryptTest {
    @Test
    fun conscryptEstSurLeClasspathDeProduction() {
        val chargeur = ConscryptTest::class.java.classLoader
        Class.forName("org.conscrypt.OpenSSLProvider", false, chargeur)
        Class.forName("org.conscrypt.Conscrypt", false, chargeur)
    }
}
