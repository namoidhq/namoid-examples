import java.util.Properties
plugins { id("com.android.application"); id("org.jetbrains.kotlin.android"); id("org.jetbrains.kotlin.plugin.compose") }
val local = Properties().apply { val file = rootProject.file("local.properties"); if (file.exists()) file.inputStream().use { load(it) } }
fun setting(name: String, fallback: String) = local.getProperty("namoid.$name", fallback)
fun quoted(value: String) = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
val webOrigin = setting("webOrigin", "https://android-twa.example.com")
android {
    namespace = "in.namoid.examples.androidtwa"; compileSdk = 36
    defaultConfig {
        applicationId = "in.namoid.examples.androidtwa"; minSdk = 28; targetSdk = 36; versionCode = 1; versionName = "0.1.0"
        buildConfigField("String", "ISSUER", quoted(setting("issuer", "https://your-instance.example.com")))
        buildConfigField("String", "NATIVE_CLIENT_ID", quoted(setting("nativeClientId", "")))
        buildConfigField("String", "WEB_CLIENT_ID", quoted(setting("webClientId", "")))
        buildConfigField("String", "PLAY_PROJECT_NUMBER", quoted(setting("playProjectNumber", "0")))
        buildConfigField("String", "WEB_ORIGIN", quoted(webOrigin))
        buildConfigField("String", "API_AUDIENCE", quoted(setting("apiAudience", "$webOrigin/api")))
        val statements = """[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"web","site":"$webOrigin"}}]"""
        resValue("string", "asset_statements", statements.replace("\"", "\\\""))
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
dependencies {
    implementation("in.namoid:android:${setting("sdkVersion", "0.1.0-SNAPSHOT")}")
    implementation("in.namoid:android-compose:${setting("sdkVersion", "0.1.0-SNAPSHOT")}")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation(platform("androidx.compose:compose-bom:2025.04.01"))
    implementation("androidx.compose.material3:material3")
}
