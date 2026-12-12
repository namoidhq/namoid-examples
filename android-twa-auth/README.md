# Android authentication and TWA reference

Development reference for three integrations using separate applications in one
NamoID Instance:

| Flow | Result |
|---|---|
| Native sign-in | Android holds its own DPoP-bound OAuth session and calls `/api/me`. |
| Native onboarding → TWA | Android verifies the user; the confidential web BFF obtains its own grant. No durable native session is created. |
| Signed-in Android → TWA | A destination-bound approval creates a separate web grant linked to the native session. |

The Android app consumes `in.namoid:android` and `in.namoid:android-compose`.
The Next.js BFF consumes `@namoidhq/native-web` and `@namoidhq/js`; it contains no
copied SDK implementation. Credentials stay in the Android SDK's encrypted storage
or the server-side encrypted grant store. The browser receives opaque HttpOnly
cookies. A PAR reference is the only authorization material sent over the verified
Chrome channel.

This example is unpublished development work. Building it does not enable native
authentication in a NamoID Instance. See the [acceptance suite](docs/acceptance-tests.md)
and [architecture and operational notes](docs/architecture.md). Local check results
are recorded in [validation](docs/validation.md).

## Requirements

- Node 22+, Corepack, JDK 17, Android Platform 36 and Docker/PostgreSQL 17.
- Android 9+ physical device with Chrome and Google Play; an internal Play test track.
- Access to a staging Instance with native interactions, native token issuance,
  onboarding completion and session transfer enabled for approved applications.
- A device-accessible HTTPS origin with a valid certificate; plain localhost cannot
  establish verified Chrome messaging or use `__Host-` cookies.
- Sibling `namoid-js` and `namoid-android` checkouts containing the development SDKs.

## 1. Prepare SDK artifacts

In `namoid-android`, use JDK 17 and configure `ANDROID_HOME`, then run:

```bash
./gradlew :sdk:publishReleasePublicationToLocalRepository :ui:publishReleasePublicationToLocalRepository
```

From this directory, prepare packages using an explicit reviewed JavaScript ref:

```bash
node scripts/prepare-sdk-artifacts.mjs ../../namoid-js feat/native-web ../../namoid-android
```

This builds the selected committed JS revision in a temporary directory, packs
both JS packages, and copies the locally built Maven artifacts into ignored
`vendor/`. It does not switch branches or change another checkout's source files.
Use the reviewed merge commit instead of the feature branch when available.
Inspect `vendor/provenance.json` and retain artifact hashes with pilot evidence.
Current development versions are `0.1.0-preview.0` for native-web, `3.2.0` for the
core JS dependency, and `0.1.0-SNAPSHOT` for Android. Adjust package paths together
when SDK versions change. There is no dependency on a published native-web package.

## 2. Register the applications

Configure two Customer Identity applications in the **same Instance**:

1. A public native client with DPoP required, the Android package
   `in.namoid.examples.androidtwa`, its Play signing certificate, Play Integrity
   project and supported app version. Register the callback
   `in.namoid.examples.androidtwa:/callback` even though native completion returns
   its code directly through the SDK. No intent-filter callback is needed for this
   direct-code flow; this sample does not implement a hosted AppAuth fallback.
2. A confidential web client with callback
   `https://YOUR_ORIGIN/namoid/native/callback` and PAR enabled.
3. An approved native/web relationship allowing onboarding and durable-session
   transfer. Enable `offline_access` for both clients and select phone OTP plus
   the desired MFA/profile/consent policies.
4. Register the API resource `https://YOUR_ORIGIN/api` for native access tokens.
   Keep web grants targeted at issuer UserInfo so online session checks work.

Configure issuer-domain Android passkey associations in NamoID separately. The
TWA association on this example's origin does not authorize passkeys at the issuer.

## 3. Start the web BFF

```bash
docker compose up -d postgres
cp web/.env.example web/.env.local
# Fill in the two client IDs in their respective configs; the secret stays here.
# Generate SESSION_ENCRYPTION_KEY with: openssl rand -hex 32
cd web
corepack pnpm install
corepack pnpm db:setup
corepack pnpm dev
```

Forward your configured HTTPS origin to port 3020 without changing its external
host. The reverse proxy must preserve the external `Host` and overwrite trusted
forwarded-host/proto headers; do not expose the Next.js listener publicly. The BFF
requires request URLs and POST Origin headers to match `APP_ORIGIN` exactly.
Serve `/.well-known/assetlinks.json` directly without authentication or redirects.
`ANDROID_CERT_SHA256` accepts the current and next approved Play signing certificate
fingerprints, comma-separated. Use the **app signing** certificate, not upload key.
The example publishes only TWA URL handling and verified messaging relations.

Keep the database on a private network. The Compose password is local-only; use
separate credentials and TLS for a remote database. Protect the encryption key as
a server secret, and use the same key across workers and restarts. Key loss makes
stored grants unreadable; key rotation requires an explicit migration.

Run the cleanup command at least once per minute with a restricted scheduler:

```bash
corepack pnpm cleanup
```

It revokes expired/unconfirmed/replaced grants and retries revocation failures.
It is a CLI command, never an unauthenticated HTTP endpoint. Monitor failures and
backlog in `example_grants`; do not log payloads. Keep it running after disabling
new sign-ins until outstanding grants are cleaned up.

## 4. Build and distribute Android

```bash
cd ../android
cp local.properties.example local.properties
# Set issuer, nativeClientId, webClientId, playProjectNumber, webOrigin and apiAudience.
./gradlew :app:assembleDebug :app:lintDebug
```

The APK contains public settings only. It never contains the web secret, BFF
encryption key, database URL or web PKCE verifier. Configure your own release
signing through your normal secure build pipeline; no signing key is committed.
Build an app bundle with `:app:bundleRelease`, sign it in that pipeline, and install
through the configured Play test track. A sideloaded debug build is useful for UI
inspection but is not evidence that production Play Integrity works.

Open the app and use **Sign in to Android**, **Call protected API**, **Renew native
session**, and **Open signed-in web application**. Sign out, then use **Sign in and
continue to web** to test onboarding without a native session. Policies may request
passkeys, TOTP, recovery codes, profile fields or consent through the SDK UI.

## Verification

```bash
cd web
corepack pnpm test
corepack pnpm typecheck
corepack pnpm build
corepack pnpm exec playwright install chromium
corepack pnpm test:browser
```

Tests default to embedded PostgreSQL (PGlite) with real signed proof fixtures.
Set `TEST_DATABASE_URL` to a **dedicated disposable database** to run the same suite
against PostgreSQL; tests reset the `example_*` tables. CI uses PostgreSQL 17.
Automated tests are not substitutes for the physical-device acceptance suite.

## Support boundary

No social login, federation, generic token exchange or hosted-auth fallback is
implemented here. Native UI delegates policy to NamoID. Android does not create
an issuer SSO cookie or receive a portable browser login token. Identify users by
`(iss, sub)`; matching phone numbers never link identities across Instances.

## CI

The manually dispatched **Android TWA reference** workflow builds the selected
reviewed SDK revisions, runs tests against PostgreSQL 17, builds the BFF, and
compiles/lints the Android consumer. It publishes only short-lived CI artifacts.
Push the SDK commits first; for private SDK repositories, configure a read-only
`SDK_READ_TOKEN` restricted to those repositories. Public repositories need no
additional token. After SDK packages are released, replace local artifact inputs
with pinned published versions and enable ordinary pull-request checks.
