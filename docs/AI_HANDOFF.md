# PRANA AI Handoff

Last updated: 2026-12-04

## Production integration status

### 1. SMTP email delivery

**Already implemented**

- `EmailSmtpNotifier` sends registration OTP, emergency scan alerts and test alerts.
- SMTP supports authenticated servers, STARTTLS, implicit SSL and bounded delivery timeouts.
- OTP and alert paths use the same notifier and never include location data.

**Code changes made**

- Added `SMTP_USE_TLS`, `SMTP_USE_SSL` and `SMTP_TIMEOUT_SECONDS`.
- Added explicit production startup validation for SMTP host and from-address.
- Added SMTP delivery unit coverage.

**Required credentials/configuration**

- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_USER`
- `SMTP_PASSWORD`
- `SMTP_FROM`
- `SMTP_USE_TLS`
- `SMTP_USE_SSL`
- `SMTP_TIMEOUT_SECONDS`

Use a Gmail app password or an approved transactional provider. STARTTLS normally uses port 587 with `SMTP_USE_TLS=true`; implicit TLS normally uses port 465 with `SMTP_USE_SSL=true, SMTP_USE_TLS=false`.

**End-to-end test**

1. Configure the SMTP variables in `backend/.env`.
2. Register a real test account and verify the OTP email.
3. Configure an emergency contact and send a test alert.
4. Scan a real QR and verify the family email arrives without location data.

**Blocked until credentials supplied**

- Real inbox delivery, provider authentication, and deliverability testing.

### 2. Web Push notifications with VAPID

**Already implemented**

- The existing frontend registers a service worker, subscribes with the VAPID public key and unsubscribes through the existing API.
- The backend stores subscriptions by owner and exposes the public-key/test-subscription routes.
- Test pushes and due-dose pushes are sent through `pywebpush`.
- 404/410 push endpoints are removed from the subscription table.
- Due-dose delivery is scheduled by an in-process loop and uses `push_sent_at` as a duplicate-send guard.

**Code changes made**

- Added reusable push delivery and due-dose scheduling service.
- Added the in-process 60-second reminder delivery loop.
- Added timezone-aware scheduled-dose generation.
- Added production VAPID validation.
- Added dead-subscription cleanup coverage.

**Required credentials/configuration**

- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT`, for example `mailto:ops@example.com`

Generate one key pair. Never expose or commit the private key.

**End-to-end test**

1. Configure VAPID keys.
2. Run PRANA over HTTPS or localhost.
3. Turn on browser notifications and confirm subscription persistence.
4. Call `POST /api/push/test`.
5. Set a reminder a few minutes ahead and confirm the due-dose notification.
6. Verify 404/410 subscription cleanup.

**Blocked until credentials supplied**

- Real browser subscription and push delivery testing.
- Production keys must also match the browser's applicationServerKey and backend private key.

## Web Push scheduler reliability findings

The existing implementation is now hardened against the following production failure modes:

- **Concurrent workers:** `dose_logs.push_claimed_at` is claimed atomically before delivery. Only one worker can claim a due dose.
- **Restart recovery:** Claims older than five minutes are eligible again, recovering work left incomplete by a terminated process.
- **Duplicate prevention:** `push_sent_at` is written only after successful delivery and prevents later passes from resending.
- **Failed delivery:** Failed network attempts clear the claim and retain retry eligibility; 404/410 subscriptions are removed.
- **Event-loop reliability:** Delivery runs in a worker thread rather than blocking FastAPI request/event-loop work.
- **Timezone handling:** User timezone settings resolve reminder slots and store scheduled delivery as UTC instants.

Migration `0004_dose_push_delivery_claim` must be applied before scheduler delivery. Automated tests cover duplicate prevention, stale-claim recovery, concurrent claim winners, failed delivery and timezone conversion.

### 3. Google Cloud Vision handwriting OCR

**Already implemented**

- Per-upload handwriting consent is enforced.
- Images/PDF pages are prepared with EXIF removed and hand-writing-specific limits.
- Vision `document_text_detection` converts text into OCR fields.
- Every handwriting field is flagged and confidence is capped.
- Missing credentials, disabled service, API failure and timeouts fall back to assisted manual entry.
- Daily and existing document quotas remain enforced.

**Code changes made**

- Added `google-cloud-vision>=3.7,<4.0` to `backend/requirements.txt`.
- Added production credential-path validation.
- Added `tzdata` for cross-platform timezone handling.

**Required credentials/configuration**

- `ENABLE_HANDWRITING=true`
- `GOOGLE_APPLICATION_CREDENTIALS=/absolute/server/path/service-account.json`
- `HANDWRITING_DAILY_LIMIT`
- Cloud Vision API enabled for the Google Cloud project
- Service account with the required Vision API permission

The service-account JSON must remain outside Git and outside the source tree or be mounted by the deployment platform as a secret file.

**End-to-end test**

1. Supply a valid service-account file and enable Cloud Vision.
2. Upload a real de-identified handwriting image with consent.
3. Verify `ocr_method=cloud_vision`, every field is flagged and confidence <=0.79.
4. Tick `I checked every field` and confirm.
5. Test missing credentials and disabled service; both must switch to manual entry.
6. Run the feasibility script against a de-identified handwriting set.

**Blocked until credentials supplied**

- Real Cloud Vision API calls and measured handwriting accuracy.

## External account setup checklist

- Email/SMTP provider account
- Google Cloud project and service account
- VAPID key pair
- HTTPS deployment origin for browser push

## Comprehensive release review

The following code-level readiness fixes were verified or added:

- Production rejects SQLite, insecure cookies, wildcard origins and placeholder JWT/Fernet/VAPID/Vision configuration.
- Test push and test-alert endpoints have 3/hour per-owner limits.
- OTP send and confirmation attempt abuse are both limited.
- Push subscription endpoint/key validation is enforced.
- Settings and timezone inputs are validated.
- Reminder source records must belong to and be confirmed by the owner.
- Record edits enforce prescription or lab field whitelists.
- Upload reads are bounded to the 10 MB limit.
- Revoked/expired doctor shares create denied audit entries.
- Stuck OCR documents are recovered to a failed/manual-retry state at startup.

## No deployment performed

No credentials were invented or committed. No Git history, branch or deployment operations were performed.
