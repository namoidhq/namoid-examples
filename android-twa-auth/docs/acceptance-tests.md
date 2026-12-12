# Pilot acceptance checklist

Record build SHA, artifact hashes, device/Android/Chrome versions, distribution
track, package/certificate configuration and redacted pass/fail evidence. Never
record OTPs, raw tokens, integrity responses, cookie handles or personal details.

## Native session

- [ ] Play-installed app passes configured integrity checks; an unapproved build fails.
- [ ] New and returning India phone users complete OTP, including expiry and resend.
- [ ] Required TOTP enrollment/verification, recovery codes, profile and consent run.
- [ ] Passkey registration/sign-in works with issuer associations and user verification.
- [ ] Protected API returns the same `(iss, sub)` as the native grant.
- [ ] Wrong key, absent proof, wrong audience and replay fail.
- [ ] Native refresh rotates successfully; ambiguous responses require sign-in again.
- [ ] Process death, backup restore, lost proof key and certificate rotation fail safely.

## Onboarding to TWA

- [ ] Onboarding creates a web session and leaves Android without a durable session.
- [ ] The web callback identifies the same Instance-owned user as native verification.
- [ ] Correct Chrome session/origin/launch completes exactly one destination request.
- [ ] Wrong origin, stale launch, concurrent launches and attacker-owned PAR fail.
- [ ] Expired/replayed authorization or disabled native/web relationship fails.
- [ ] No native credential or web secret appears in messages, URLs or browser storage.

## Durable native session to TWA

- [ ] Transfer preserves the native session and creates a separate web grant.
- [ ] Missing destination assurance produces additional native steps.
- [ ] Same-user web replacement succeeds; different-user confirmation is explicit.
- [ ] Cancel/expired confirmation preserves the original session and revokes pending grant.
- [ ] Web-only logout leaves the native session usable.
- [ ] Native logout, parent expiry and refresh replay terminate dependent web sessions.
- [ ] Revocation racing with code exchange cannot leave an active orphan child.

## Operations

- [ ] SMS cooldowns, aggregate budgets, country limits and spend controls hold.
- [ ] Integrity, SMS, issuer and database outages deny incomplete authentication safely.
- [ ] Provider timeout does not cause uncontrolled SMS resend or refresh replay.
- [ ] Cleanup runs every minute and recovers after a provider revocation outage.
- [ ] BFF refresh serialization works across two server workers on PostgreSQL.
- [ ] Logs/APM/proxy analytics contain no credentials or callback query strings.
- [ ] Feature shutdown preserves required refresh/revoke operations.

Passing code checks alone does not complete this checklist. Obtain client
acceptance on their own domains and signing configuration before expanding pilot
availability. No production support declaration is made by this example.
