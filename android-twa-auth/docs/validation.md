# Local validation

This records development checks, not production qualification.

| Check | Result |
|---|---|
| Clean SDK artifact preparation | Passed from committed JS revision `15cfa0775c4e1243f83dbeef4097770d0851f928`; consumes local Android Maven artifacts from revision `961b0f00c3792e1e84bd96629a3159baaddfac4e` |
| Frozen package install | Passed against freshly prepared unpublished SDK tarballs |
| BFF integration/security suite | 25 tests pass on PGlite and on an isolated real PostgreSQL 19 server |
| Concurrent web refresh | Two database-backed requests perform exactly one refresh; production PostgreSQL row locking exercised |
| Web type check and production build | Passed on Node 24; CI targets Node 22 |
| Production-server smoke | Actual Next.js routes pass configured HTTPS proxy/Host checks, serve Digital Asset Links and the generated SDK bridge |
| Chromium UI smoke | Signed-out/signed-in states pass without page errors using synthetic session responses |
| Android consumer | `:app:assembleDebug` and `:app:lintDebug` pass using JDK 17, Platform 36 and locally packaged SDK dependencies |
| Android lint | Zero errors, two dependency-update warnings; no suppressed baseline |
| Manual CI workflow | `actionlint` passes; workflow not dispatched locally, PostgreSQL 17 configured in CI |

Regressions cover state/issuer/PKCE binding, callback consumption, encrypted-record
integrity, proof replay, signed JWT/DPoP validation, concurrent browser launches,
CSRF/origin/body limits, account-switch confirmation/cancellation and session
changes, expiry, logout, pending-grant cleanup, provider outages, refresh response
loss and rotated-token custody. A bootstrap script-escaping test failed before the
serialization correction and passes afterward.

The BFF tests use a deterministic issuer fixture with real signed ID/access tokens
and DPoP proofs. They do not contact a live NamoID Instance. The real PostgreSQL
server used for local validation was temporary and was stopped after testing.
No physical Android device, Play distribution, live Play Integrity, SMS, device
passkey or verified Chrome/TWA acceptance is claimed. No staging/production feature
flags were changed and no registry artifacts were published. Run the separate
[acceptance suite](acceptance-tests.md) with configured staging applications.
