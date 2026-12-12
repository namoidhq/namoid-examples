package `in`.namoid.examples.androidtwa

import androidx.core.net.toUri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import `in`.namoid.android.*
import `in`.namoid.android.ui.AuthenticationView
import java.net.URI
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    private var bridge: TwaHandoff? = null
    override fun onDestroy() { bridge?.close(); bridge = null; super.onDestroy() }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val project = BuildConfig.PLAY_PROJECT_NUMBER.toLongOrNull() ?: 0L
        if (BuildConfig.NATIVE_CLIENT_ID.isBlank() || BuildConfig.WEB_CLIENT_ID.isBlank() || project <= 0L) {
            setContent { MaterialTheme { Text("Configure the public client settings in local.properties, then rebuild.", Modifier.padding(24.dp)) } }
            return
        }
        val sdk = NamoId(this, URI(BuildConfig.ISSUER), BuildConfig.NATIVE_CLIENT_ID, setOf(BuildConfig.WEB_ORIGIN))
        val integrity = PlayIntegrity(this, project)
        val passkeys = NativePasskeys(this)
        val actions = listOf("phone.send", "phone.verify", "totp.begin_enrollment", "totp.activate", "totp.verify", "recovery_code.verify", "passkey.begin", "passkey.verify", "profile.submit", "consent.decide")
        setContent { MaterialTheme {
            var interaction by remember { mutableStateOf<Interaction?>(null) }
            var signedIn by remember { mutableStateOf(sdk.hasSession()) }
            var busy by remember { mutableStateOf(false) }
            var error by remember { mutableStateOf<String?>(null) }
            var notice by remember { mutableStateOf<String?>(null) }
            var requestUri by remember { mutableStateOf<String?>(null) }
            val retryKeys = remember { mutableMapOf<String, String>() }
            val scope = rememberCoroutineScope()
            fun run(operation: suspend () -> Unit) {
                if (busy) return
                busy = true; error = null; notice = null
                scope.launch {
                    try { operation() }
                    catch (cancelled: CancellationException) { throw cancelled }
                    catch (failure: Exception) {
                        error = (failure as? NamoIdException)?.code ?: "Request failed. Check your connection and try again."
                        interaction = runCatching { sdk.resume() }.getOrNull()
                    } finally { signedIn = sdk.hasSession(); busy = false }
                }
            }
            LaunchedEffect(Unit) { interaction = runCatching { sdk.resume() }.getOrNull() }
            DisposableEffect(Unit) { onDispose { bridge?.close(); bridge = null } }
            fun finishWeb(reference: String) {
                bridge?.authorizationReady(reference)
                interaction = null; requestUri = null
                notice = "Continue in the web application."
            }
            fun openWeb() {
                bridge?.close(); requestUri = null
                bridge = TwaHandoff(this@MainActivity, BuildConfig.WEB_ORIGIN.toUri(), (BuildConfig.WEB_ORIGIN + "/namoid/native/bootstrap").toUri(), onRequest = { reference -> run {
                    requestUri = reference
                    interaction = if (interaction == null && sdk.hasSession()) sdk.startWebTransfer(reference, actions)
                        else sdk.bindWebRequest(requireNotNull(interaction), reference)
                    if ("complete" in interaction!!.allowedActions) {
                        val result = sdk.complete(interaction!!)
                        if (result.optString("status") == "authorization_ready") finishWeb(reference)
                    }
                } }, onFailure = { code -> error = code; requestUri = null })
                bridge!!.launch()
            }
            fun start(mode: String) = run {
                val payload = sdk.startPayload(mode, actions, sdk.attestationChallenge(),
                    targetClientId = if (mode == "web_authorization") BuildConfig.WEB_CLIENT_ID else null,
                    redirectUri = if (mode == "native_code") "in.namoid.examples.androidtwa:/callback" else null,
                    scope = "openid profile phone offline_access",
                    resource = if (mode == "native_code") BuildConfig.API_AUDIENCE else null)
                interaction = sdk.start(payload, integrity.tokenFor(payload))
            }
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("NamoID", style = MaterialTheme.typography.labelLarge)
                Text("Android sign-in example", style = MaterialTheme.typography.headlineMedium)
                if (interaction == null) {
                    if (signedIn) {
                        Text("You’re signed in on this device.")
                        Button(enabled = !busy, onClick = { run {
                            val result = sdk.authenticatedRequest(URI(BuildConfig.WEB_ORIGIN + "/api/me"))
                            notice = "API verified account: " + result.getString("subject")
                        } }) { Text("Call protected API") }
                        Button(enabled = !busy, onClick = { run { sdk.refresh(); notice = "Session renewed." } }) { Text("Renew native session") }
                        Button(enabled = !busy, onClick = { openWeb() }) { Text("Open signed-in web application") }
                        OutlinedButton(enabled = !busy, onClick = { run { sdk.logout(); notice = "Signed out on this device." } }) { Text("Sign out of Android") }
                    } else {
                        Button(enabled = !busy, onClick = { start("native_code") }) { Text("Sign in to Android") }
                        OutlinedButton(enabled = !busy, onClick = { start("web_authorization") }) { Text("Sign in and continue to web") }
                    }
                } else {
                    AuthenticationView(interaction!!, busy, error, dispatch = { action, input -> run {
                        val retryKey = "${interaction!!.id}|$action|${input}"
                        val key = retryKeys.getOrPut(retryKey) { UUID.randomUUID().toString() }
                        val payload = sdk.actionPayload(interaction!!, action, input,
                            challenge = if (action == "phone.send") sdk.attestationChallenge() else null, idempotencyKey = key)
                        interaction = sdk.advance(interaction!!, payload, if (action == "phone.send") integrity.tokenFor(payload) else null)
                        retryKeys.remove(retryKey)
                        if (action == "passkey.begin") {
                            val enrolling = input.optString("purpose") == "enroll"
                            val options = requireNotNull(interaction!!.publicKeyOptions)
                            val credential = if (enrolling) passkeys.register(this@MainActivity, options) else passkeys.authenticate(this@MainActivity, options)
                            interaction = sdk.advance(interaction!!, sdk.actionPayload(interaction!!, "passkey.verify", JSONObject().put("credential", credential).apply { if (enrolling) put("purpose", "enroll") }))
                        }
                    } }, complete = { run {
                        when (sdk.complete(interaction!!, "in.namoid.examples.androidtwa:/callback").optString("status")) {
                            "signed_in" -> { interaction = null; notice = "Signed in to Android." }
                            "verified" -> openWeb()
                            "authorization_ready" -> finishWeb(requireNotNull(requestUri))
                        }
                    } })
                    OutlinedButton(enabled = !busy, onClick = { run {
                        sdk.cancel(interaction!!); interaction = null; bridge?.close(); bridge = null; requestUri = null; retryKeys.clear()
                    } }) { Text("Cancel sign-in") }
                }
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (interaction == null) error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                notice?.let { Text(it) }
            }
        } }
    }
}
