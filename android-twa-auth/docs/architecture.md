# Reference architecture and operating boundaries

## Authorization ownership

Android generates its own proof key and PKCE transaction. In onboarding mode it
retains only temporary interaction credentials. Chrome opens the BFF bootstrap
page; the BFF creates its own state, nonce, verifier and authenticated PAR request.
The verified messaging channel sends the PAR reference and launch correlation to
Android. Android binds/approves that destination request and tells the page it is
ready. Browser authorization and confidential exchange create the web session.
Native access/refresh tokens never enter page messages, URLs or browser storage.

The BFF intentionally uses the SDK's lower-level `createNativeWebClient` so the
example can render account-switch confirmation and manage grant cleanup itself.
It serves the installed SDK bridge as a generated public file during build; the
generated file is ignored and not a separately maintained implementation.

## Persistence and failure handling

Use a separate example-owned PostgreSQL database. PKCE transactions, pending
account-switch identities and grants are encrypted with AES-256-GCM and per-record
authenticated context. Cookie handles are hashed before database lookup. Sessions
reference grants; bearer/refresh tokens are never returned by session endpoints.
Atomic DELETE RETURNING consumes callbacks once. Unique insert/expiry replacement
provides shared DPoP replay protection across workers. Grant row locks serialize
web refresh, cleanup and activation; session replacement and old-grant termination
commit in one database transaction.

Pending grants have 60 seconds to establish a web session. Unconfirmed and
abandoned grants remain queued for revocation. Active web sessions have an example
maximum of eight hours, still bounded by issuer/parent-session policy. Cleanup
removes local sessions before attempting provider revocation and retries failures
after one minute. Cleanup must be scheduled; the web process does not start timers.

The authenticated session endpoint performs online UserInfo validation on every
request, with server-side refresh under a row lock when necessary. Missing/expired
or parent-revoked grants cannot continue as authenticated sessions. An ambiguous
refresh is never retried automatically: local authority is terminated and the
grant is queued for revocation. A transient UserInfo outage denies the request
without treating it as successful authentication.

The example `/api/me` validates signed native access tokens for its registered
audience and the corresponding DPoP request proof. It uses offline JWT validation;
revocation becomes visible there at access-token expiry. Do not promise immediate
native API revocation from this endpoint. Web session checks use the issuer online.

## Account conflicts

The callback compares issuer and subject with the existing web session. A different
account requires a browser-bound, CSRF-protected confirmation. Cancellation queues
the new grant for revocation while preserving the previous session. The old grant
is queued for revocation only after new-session persistence succeeds. Expired
confirmation cannot establish a session; cleanup revokes its pending grant.

## Remaining qualification

Real Play Integrity/SMS/passkey/Chrome-channel acceptance needs configured staging
applications and a signed Play-distributed build. Rotation, multiple Chrome launches,
process death, device-key loss and source logout/replay must be exercised there.
If the Android SDK reports a network failure during logout, its local credentials
may already be cleared while server revocation remains unconfirmed. Verify server
termination through an administrative session view before claiming global logout;
durable offline revocation retry is a separate SDK release gate.

Provider calls use bounded timeouts. A database/network failure after a successful
token exchange or rotation can make delivery uncertain; do not repeat authorization
or refresh blindly. Inspect/revoke the affected pilot session through NamoID and
restart sign-in. Schedule cleanup and alert on its errors. Exactly-once coordination
between an external OAuth server and the example database is not claimed.

Apply edge request/body/connection limits to bootstrap, callback and native API
routes, and configure database backups/retention. Exclude callback query strings,
Cookie, Authorization, DPoP, OTP, form bodies and database payloads from proxy/APM
logs. Use synthetic users in test evidence. Keep Console/Management credentials
out of the runtime app. This repository does not enable production feature flags.
