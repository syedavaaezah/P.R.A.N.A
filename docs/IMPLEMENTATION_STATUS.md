# PRANA Implementation Status

Last verified: 2026-12-04

## Repository assessment

- Working branch: `integration/prana-v1`
- The integration worktree contained pre-existing modifications and untracked files; those changes were preserved.
- The original `P.R.A.N.A` directory was not modified.
- No commits, pushes, merges, branch switches, or destructive Git operations were performed.

## Implemented features

- Authentication, refresh-token rotation, logout, registration OTP/verification, account profile and onboarding.
- Document upload, encrypted storage, quality precheck, local Tesseract OCR, PDF handling, review and confirmation.
- Google Cloud Vision handwriting integration with consent and manual-entry fallback paths.
- Medical timeline, record editing/deletion, lab lists, lab trends and report consolidation.
- Medication plans, dose scheduling, today view, taken/skipped/snooze actions and adherence.
- Emergency profile, contacts, guidance, QR generation/rotation/download, public emergency view and alert handling.
- Doctor sharing links, public scoped views, expiry/revocation and access-history auditing.
- Audit history and CSV export.
- Home summary, rule-based insights and settings.
- Push subscription management and test-push support.
- Synthetic demo seed script and synthetic OCR evaluation tooling.

## Verified workflows

- Backend test suite: **87 passed**.
- Backend Ruff: **passed**.
- Frontend TypeScript and Vite production build: **passed**.
- Alembic migration: `0004_dose_push_delivery_claim` is the current head.
- OpenAPI export matches the live FastAPI application.
- Synthetic demo seed script executed successfully.
- Tesseract executable is available locally.
- No frontend source files were changed during integration verification.
- SMTP STARTTLS delivery path, Google Cloud Vision fallback/flagging, push dead-subscription cleanup and timezone-aware reminder scheduling have focused automated coverage.
- Web Push scheduler has automated coverage for duplicate prevention, stale-claim restart recovery, concurrent claim winners, failed-delivery retry and timezone conversion.

## Unverified workflows

- Real SMTP delivery credentials and email delivery.
- Telegram delivery credentials.
- Twilio SMS when separately enabled (not required for the normal demo).
- Google Cloud Vision handwriting credentials and real handwriting accuracy.
- Real Web Push delivery with browser-generated VAPID subscriptions.
- Real phone emergency-QR scan over HTTPS/tunnel.
- Browser smoke tests at 1440 px and 390 px.
- Real credential-backed SMTP, VAPID and Google Cloud Vision delivery.

## OCR evaluation status

The evaluation runner is implemented and accepts the real pipeline predictor. Its `run_eval_pipeline` adapter is wired to the same OCR pipeline used by the application. No accuracy claim is made until a suitable ground-truth sample set is executed and measured.

No synthetic or real sample pairs are included in `backend/app/ocr/eval/samples/` or `samples_handwritten/`; therefore no measured accuracy table is available in the repository.

## External dependencies and credentials

- `JWT_SECRET`
- `FILE_ENCRYPTION_KEY`
- `PUBLIC_BASE_URL`
- SMTP host/user/password/from address
- Optional Telegram bot token
- Optional Twilio credentials
- Optional Google Cloud Vision credentials
- VAPID public/private key pair and subject

These values must remain in environment configuration and must not be committed.

## Initial production integrations

### SMTP

- Implemented: STARTTLS, implicit SSL and authenticated SMTP delivery for OTP and emergency alerts.
- Configuration: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_USE_TLS`, `SMTP_USE_SSL`, `SMTP_TIMEOUT_SECONDS`.
- Automated coverage: SMTP transport and STARTTLS unit test.
- Test procedure: register a real account, receive OTP, send test emergency alert and verify the scan email.
- Remaining blocker: external SMTP account credentials and inbox/deliverability verification.

### Web Push

- Implemented: subscription registration, test delivery, due-dose delivery loop, timezone-aware scheduling and 404/410 subscription cleanup.
- Configuration: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
- Automated coverage: 404/410 dead-subscription cleanup and reminder workflow tests.
- Test procedure: subscribe a browser over HTTPS/localhost, send test push, create a near-term dose and verify arrival.
- Remaining blocker: VAPID key pair and real browser subscription.

### Google Cloud Vision handwriting OCR

- Implemented: consent checks, EXIF stripping, page preparation, Cloud Vision call adapter, all-field flagging and manual fallback.
- Dependency: `google-cloud-vision>=3.7,<4.0`.
- Configuration: `ENABLE_HANDWRITING=true`, `GOOGLE_APPLICATION_CREDENTIALS`, `HANDWRITING_DAILY_LIMIT`.
- Automated coverage: flag-everything, capped confidence and credential/API timeout fallback tests.
- Test procedure: run with a real de-identified image and a mounted service-account JSON.
- Remaining blocker: Google Cloud project, Cloud Vision API enablement, service-account credential and real accuracy evaluation.

## Deployment blockers

1. Set production secrets and a valid Fernet file-encryption key.
2. Set `ENVIRONMENT=production`, `COOKIE_SECURE=true`, a PostgreSQL `DATABASE_URL`, and the real frontend/public URLs.
3. Configure SMTP or another approved alert channel before relying on emergency scan alerts.
4. Configure VAPID keys before enabling real Web Push delivery.
5. Configure Google Cloud Vision credentials only if handwriting OCR is to be enabled.
6. Run migrations and the seed script only against the intended environment.
7. Complete HTTPS/browser/mobile and real SMTP/Web Push verification.
8. Provide or generate ground-truth OCR samples before publishing OCR accuracy claims.

## Web Push scheduler reliability

- Database migration `0004_dose_push_delivery_claim` adds `dose_logs.push_claimed_at` for a short-lived delivery lease.
- Delivery claims are acquired atomically before network delivery; stale claims expire after five minutes for restart recovery.
- `push_sent_at` is set only after at least one subscription succeeds, preventing successful pushes from being retried.
- Failed deliveries clear the claim so later scheduler passes retry them; 404/410 subscriptions are deleted.
- Scheduler network work runs off the FastAPI event loop.
- The 60-second scheduler loop is suitable for the documented single-worker deployment model and is protected against duplicate claims if workers overlap.

## Comprehensive integration review

Additional code-level readiness fixes completed:

- Production startup validates PostgreSQL, exact frontend origin, absolute public URL, secure cookies, Fernet encryption key, SMTP settings, VAPID subject and Cloud Vision credentials.
- Push test and emergency test-alert endpoints are limited to three calls per hour per owner.
- OTP send attempts are limited by IP; confirmation attempts are limited by target.
- Push subscription endpoints and keys are validated by Pydantic.
- Settings validate timezone names, meal times and lab stale periods.
- Reminder plans reject foreign or unconfirmed source record IDs.
- Timeline record updates enforce record-type field whitelists.
- Upload requests read at most 10 MB plus one byte before OCR processing.
- Revoked or expired doctor share links write `share_denied` audit entries.
- Stuck OCR jobs older than 30 minutes are failed during application startup.

## Known defects and caveats

- The repository has an existing local SQLite database and local environment state; neither is treated as deployment configuration.
- Two FastAPI test deprecation warnings remain for `HTTP_422_UNPROCESSABLE_ENTITY`.
- The frontend bundle has a Vite chunk-size warning.
- The warning is a build optimization warning, not a failed build.
- `SHOW_UNREVIEWED_GUIDANCE=true` is appropriate only for demo mode; production review policy must be explicit.

## Security review follow-up

Two medium-confidence security findings were remediated and covered by focused regression tests:

- Registration OTP confirmation now locks a target after five invalid attempts for 15 minutes.
- Public emergency alert retry now requires the latest scan alert to be failed and limits retries to three failed alerts per QR per hour.
