import java.util.Properties
pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
val local = Properties().apply { val file = file("local.properties"); if (file.exists()) file.inputStream().use { load(it) } }
val sdkRepository = providers.environmentVariable("NAMOID_MAVEN_REPOSITORY").orNull
    ?: local.getProperty("namoid.mavenRepository") ?: "../vendor/maven"
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google(); mavenCentral()
        exclusiveContent {
            forRepository { maven { url = uri(sdkRepository) } }
            filter { includeGroup("in.namoid") }
        }
    }
}
rootProject.name = "namoid-android-twa-reference"
include(":app")
