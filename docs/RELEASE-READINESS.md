# Release readiness checklist

Project: AI Video Studio / AI Video Platform  
Worker: `old-mountain-daf9`  
Frontend: GitHub Pages  
Target release date: 2027-01-11

This checklist is a release gate. A checked item must have evidence; do not mark an item complete based only on source-code inspection.

## Verified in development

- [x] Worker module syntax check passes in GitHub Actions.
- [x] Dependency-free Worker route tests pass in GitHub Actions.
- [x] Frontend inline JavaScript syntax and contract tests pass in GitHub Actions.
- [x] Wrangler configuration contract test confirms `AI`, `JOBS_KV`, and `AI_PLAN_LIMITER`.
- [x] Rate limiter configuration is 10 requests per 60 seconds.
- [x] Worker source keeps actual video generation disabled.
- [x] Worker source keeps Magic Hour generation disabled.
- [x] Public `/health` endpoint returned healthy in a read-only check.
- [x] Public `/video-model-test` reported model ready with generation disabled.

## Initial launch rate-limit policy

For the initial launch, retain the existing session-UUID rate-limit key together with Turnstile verification. Do not add IP-based limits or device fingerprinting as part of this release unless a separately reviewed abuse pattern demonstrates the need and the user approves the change.

This is a consciously accepted limitation, not a strict per-user or per-device quota: a caller can create new UUIDs and obtain additional session buckets. Turnstile is an additional abuse barrier, not proof of a unique person or device. Monitor for concrete abuse signals after launch and revisit the policy only if evidence justifies the privacy, fairness, and operational trade-offs. Do not claim the session limiter prevents all automated abuse.

## Known rate-limit limitation

The simulated job endpoint currently keys its native rate limiter by a validated client-generated session UUID. This avoids unfairly grouping users behind shared mobile-network or proxy IP addresses, but a caller can create new UUIDs and obtain additional session buckets. Turnstile verification is an additional abuse barrier, not proof of a unique person or device.

Do not describe this as a strict per-user or per-device quota. Any future IP-based or fingerprint-based control must be reviewed for shared-network fairness, privacy, retention, and operational cost, then tested separately. Do not add it blindly.

## Required before release

- [ ] Confirm Cloudflare Production bindings in dashboard: `AI`, `JOBS_KV`, and `AI_PLAN_LIMITER`.
- [ ] Confirm Cloudflare secret names are present without exposing secret values; verify Turnstile secret and any required provider secret privately.
- [ ] Browser-test GitHub Pages origin against Worker CORS and Turnstile hostname validation.
- [ ] Run a controlled real Turnstile + `/generate` integration test, with user approval and awareness that Workers AI usage may consume included usage/credits.
- [ ] Run a controlled `/create-job` + `/job-status` test to verify KV persistence and read-after-write behavior.
- [ ] Verify rate-limit enforcement in a controlled test without generating excessive requests.
- [ ] Confirm GitHub Pages publishing source, deployment workflow/settings, and rollback procedure.
- [ ] Review the final diff from `main`; ensure Wrangler bindings are retained in the release configuration.
- [ ] Confirm production rollback steps and capture the currently deployed Worker version.
- [ ] Obtain explicit release approval before merging to `main` or deploying production.

## Explicitly out of scope until separately approved

- [ ] Enabling actual video generation.
- [ ] Enabling Magic Hour generation or spending provider credits.
- [ ] Production deployment or merge to `main`.

## Evidence and limitations

Automated tests use mocked request, Turnstile, KV, and rate-limiter behavior. They do not prove live provider integration, dashboard secrets, production browser behavior, or load capacity. Public health checks are read-only and do not prove every binding is active. Keep these distinctions in release notes.

## Release rule

Do not release while any required item above is unchecked. Do not expose API keys, Turnstile secrets, account identifiers, or private credentials in screenshots, commits, logs, or chat.
