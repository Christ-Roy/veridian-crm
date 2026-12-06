pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // spake2-android n'existe que sur JitPack. Le dépôt ne sert que ce groupe, jamais le reste.
        exclusiveContent {
            forRepository { maven { url = uri("https://jitpack.io") } }
            filter { includeGroup("com.github.MuntashirAkon.spake2-java") }
        }
    }
}
rootProject.name = "telephonie-android"
includeBuild("contrat")
include(":app")
// libadb : client ADB embarqué (capture/libadb, PATCHES.md). Module Gradle du dépôt vendoré, pas un artefact.
include(":libadb")
project(":libadb").projectDir = file("capture/libadb")
