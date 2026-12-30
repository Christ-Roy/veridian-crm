import java.util.Properties

plugins {
    id("com.android.application")
    kotlin("android")
}

// Signature : clé hors dépôt (bastion), désignée par TELEPHONIE_SIGNATURE=<fichier .properties>
// (storeFile, storePassword, keyAlias, keyPassword). Sans elle, l'APK de release n'est pas signé.
val signature = System.getenv("TELEPHONIE_SIGNATURE")?.let { f -> Properties().apply { file(f).inputStream().use { load(it) } } }

android {
    namespace = "site.veridian.telephonie"
    compileSdk = 36
    ndkVersion = "28.2.13676358"

    defaultConfig {
        applicationId = "site.veridian.telephonie"
        minSdk = 31
        targetSdk = 36
        versionCode = (System.getenv("TELEPHONIE_VERSION_CODE") ?: "1").toInt()
        versionName = System.getenv("TELEPHONIE_VERSION") ?: "dev"
        // arm64 : les téléphones ; x86_64 : l'émulateur de recette (KVM). Parakeet compilé pour les deux.
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
        externalNativeBuild {
            cmake {
                arguments += listOf("-DWHISPER_DIR=${rootDir}/build-deps/whisper.cpp", "-DANDROID_STL=c++_static",
                    "-DCMAKE_BUILD_TYPE=Release")
            }
        }
    }

    // Deux applications, jamais l'une pour l'autre : contrat/MiseAJour.kt, Edition (paquets, canaux, SMS).
    buildFeatures { buildConfig = true }
    flavorDimensions += "edition"
    productFlavors {
        create("complete") { dimension = "edition" }
        create("client") { dimension = "edition"; applicationIdSuffix = ".client" }
    }

    signingConfigs {
        if (signature != null) create("release") {
            storeFile = file(signature.getProperty("storeFile"))
            storePassword = signature.getProperty("storePassword")
            keyAlias = signature.getProperty("keyAlias")
            keyPassword = signature.getProperty("keyPassword")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (signature != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    externalNativeBuild { cmake { path = file("src/main/cpp/CMakeLists.txt"); version = "3.22.1" } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    // Une fonction absente du plus vieil Android accepté (minSdk) plante chez le client : lancé par construire.sh, il bloque.
    lint { checkOnly += "NewApi"; abortOnError = true; checkReleaseBuilds = false }
    testOptions { unitTests.isReturnDefaultValues = true }
}

dependencies {
    // Material 3 : cartes et boutons de la mise en route (octobre 2025 et plus anciens).
    implementation("com.google.android.material:material:1.12.0")
    implementation("site.veridian.telephonie:contrat:1")
    implementation("androidx.work:work-runtime-ktx:2.10.1")
    // Lecture du QR de connexion (Apache 2.0, sans Google Play Services) ; caméra demandée seulement au scan.
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    // Client ADB (capture/libadb) : le shell du téléphone pour l'enregistrement et la messagerie vocale.
    implementation(project(":libadb"))
    // Conscrypt embarqué (comme JemRec) : l'appairage SPAKE2 appelle Conscrypt.exportKeyingMaterial().
    // Sans lui, libadb prend l'API cachée de la plateforme et l'appairage échoue (NoSuchMethodException, mesuré par JemRec).
    implementation("org.conscrypt:conscrypt-android:2.10.0")
    // Tests unitaires JVM (capture/ : protocole, Ogg, nommage, coexistence). Aucun test n'exige un téléphone.
    testImplementation("junit:junit:4.13.2")
}
