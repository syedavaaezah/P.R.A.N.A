# 04: API Contract (v4)

Base path `/api`. JSON in/out. `Authorization: Bearer <access_token>` unless marked **Public**. Errors `{"detail": "..."}`; 422 for validation. Pagination `?page=1&page_size=25` → `{items,total,page,page_size}`. FastAPI generates `/openapi.json`; Member B commits it to `docs/openapi.json` after Day 2 so the frontend can mock against it (see `08`). Frontend types mirror these shapes exactly.

## Auth
| Method & path | Body | Response |
|---|---|---|
| `POST /auth/register` | `{full_name,email,password,date_of_birth,phone?,accepted_prototype_notice}` | 201 `{user}` |
| `POST /auth/login` | `{email,password}` | `{access_token,expires_in,user}` + refresh cookie |
| `POST /auth/refresh` | cookie | `{access_token,expires_in}` |
| `POST /auth/logout` | | 204 |
| `GET /me` | | `{id,full_name,email,date_of_birth,age,phone,onboarding:{document,profile,contact,qr,reminders}}` |

## Settings and push
| Method & path | Notes |
|---|---|
| `GET /settings` / `PUT /settings` | `{timezone, meal_times:{breakfast,lunch,dinner,bedtime}, push_show_names, lab_stale_months}`. Changing meal times re-resolves future dose times |
| `GET /push/vapid-public-key` | `{key}` |
| `POST /push/subscribe` | `{endpoint, keys:{p256dh,auth}, user_agent}`. Idempotent on `endpoint` |
| `DELETE /push/subscribe` | `{endpoint}` |
| `POST /push/test` | Sends one test push to the user's subscriptions (3/hour) |

## Documents
| Method & path | Notes |
|---|---|
| `POST /documents/precheck` | multipart `file`. Returns `{ok, issues:[{code:"blurry|dark|glare|small|cut_off|skewed", message}], tips[]}` in <1.5 s. Nothing is stored |
| `POST /documents` | multipart `file`, `doc_type` (`auto|prescription|lab_report`), `handwritten` (bool, default false), `handwriting_consent` (bool; **must be true when `handwritten=true`**, else 400). Printed → Tesseract; handwritten → Google Cloud Vision. → 202 `{id,status:"processing",ocr_method}`. 429 `{"detail":"quota"}` when the daily handwriting limit is reached (the UI then offers manual entry) |
| `GET /documents` | `[{id,filename,doc_type,status,uploaded_at,flagged_count,original_retained}]`, filter `status`,`doc_type`,`q` |
| `GET /documents/{id}` | OCR result (shape below) |
| `GET /documents/{id}/file` | Authenticated decrypted original (`?page=n` for PDFs returns a PNG page) |
| `PUT /documents/{id}/confirm` | Body = the edited result (for handwritten documents it must also include `checked_all:true`, else 400). Validates required fields, creates confirmed records and lab values. Response: `{records:[...], reminder_defaults:[...], suggestions_created:int}` |
| `POST /documents/{id}/retry` | Re-run OCR. Optional body `{handwritten:true, handwriting_consent:true}` re-reads a failed printed document as handwriting |
| `POST /documents/{id}/manual` | Switch the document to assisted manual entry: sets `ocr_method=manual`, status `needs_review`, and returns an empty result skeleton (same shape as below, nothing flagged) for the UI to fill in. Works with no external service |
| `DELETE /documents/{id}/original` | Removes the original file only |
| `DELETE /documents/{id}` | Removes the file, records, lab values and linked reminder plans (after a confirm dialog) |

`GET /documents/{id}` response (boxes normalised 0–1 against the original page):
```json
{
  "id":"uuid","status":"needs_review","doc_type":"prescription","page_count":1,"ocr_method":"tesseract","is_handwritten":false,
  "header":{
    "record_date":{"value":"2026-10-14","confidence":0.93,"flagged":false,"status":"extracted","box":{"page":1,"x":0.62,"y":0.08,"w":0.2,"h":0.03}},
    "doctor_name":{"value":"Dr. S. Rao","confidence":0.9,"flagged":false,"status":"extracted","box":{}},
    "clinic_name":{"value":"City Clinic","confidence":0.82,"flagged":false,"status":"extracted","box":{}}
  },
  "items":[{"item_id":"tmp-1","kind":"prescription_item","fields":{
    "drug_name":{"value":"Metformin","raw":"Metformln","confidence":0.71,"flagged":true,"status":"needs_review","suggestion":"Metformin","box":{}},
    "strength":{"value":"500 mg","confidence":0.95,"flagged":false,"status":"extracted","box":{}},
    "frequency":{"value":"1-0-1","text":"Morning and night","confidence":0.9,"flagged":false,"status":"extracted","box":{}},
    "duration":{"value":"30 days","confidence":0.88,"flagged":false,"status":"extracted","box":{}},
    "timing":{"value":"After food","confidence":0.8,"flagged":false,"status":"extracted","box":{}}}}],
  "lab_items":[{"item_id":"tmp-2",
    "test_name":{"value":"HbA1c","confidence":0.97,"flagged":false,"status":"extracted","box":{}},
    "value":{"value":"7.4","confidence":0.99,"flagged":false,"status":"extracted","box":{}},
    "unit":{"value":"%","confidence":0.9,"flagged":false,"status":"extracted","box":{}},
    "ref_range":{"value":"4.0-5.6","confidence":0.85,"flagged":false,"status":"extracted","box":{}},
    "flag":"high"}],
  "warnings":["Page looked rotated; auto-corrected."]
}
```
Each field has `status: "extracted" | "needs_review" | "not_specified"`. An absent optional value has an empty `value`, null `confidence`, `flagged:false`, and `status:"not_specified"`; missing required values are flagged as `needs_review`.
`reminder_defaults` item: `{record_id, drug_name, dose_text, start_date, end_date, as_needed, times:[ReminderTime]}`.
For `is_handwritten=true` results every extracted field has `flagged:true` and `confidence` is capped at 0.79. Missing optional fields remain `not_specified` and unflagged (see `05` section 10).

## Timeline and labs (Member C)
| Method & path | Notes |
|---|---|
| `GET /records` | Confirmed only. `type,from,to,q`, pagination. Includes `document_id`, `original_retained` |
| `GET /records/{id}` / `PUT` / `DELETE` | Edit marks `edited_by_user` |
| `GET /labs/tests` | `[{test_key,display_name,count,latest_value,latest_unit,latest_flag,latest_date}]` |
| `GET /labs/{test_key}` | `{display_name,unit,ref_low,ref_high,latest:{value,date,flag},previous:{value,date}|null,delta,points:[{date,value,flag,document_id}]}` |
| `GET /labs/reports` | `[{document_id,date,report_name,key_tests:[{name,value,unit}],status}]` |

## Home, insights (Member C)
| Method & path | Notes |
|---|---|
| `GET /home/summary` | `{counts:{documents,confirmed_records,needs_review},lab_overview:{within_range,out_of_range,tests_with_history},readiness:{profile,contact,qr,medications,done,total},pending_suggestions:int}` |
| `GET /insights` | `[{id,severity:"info|attention",text,link}]` (max 5), rules in `07` |

## Reminders (Member D)
ReminderTime shape: `{id?,anchor:"breakfast|lunch|dinner|bedtime|custom",relation:"before|at|after",offset_minutes:30,custom_time:"HH:MM"|null,days_of_week:[0..6]|null,enabled:true,resolved_time:"08:30"}` (`resolved_time` is read-only).
| Method & path | Notes |
|---|---|
| `GET /reminders/plans` | Plans with their times |
| `POST /reminders/plans` | List of `{record_id?,drug_name,dose_text,start_date,end_date?,as_needed,times[]}` (used by the post-confirm dialog and manual add) |
| `PUT /reminders/plans/{id}` | Replace fields and times; future pending doses are regenerated |
| `DELETE /reminders/plans/{id}` | Stops the plan (soft: `active=false`; history kept) |
| `GET /reminders/today` | `?date=YYYY-MM-DD` (user timezone) → `{doses:[{dose_id,plan_id,drug_name,dose_text,label,scheduled_for,status,snoozed_until}],as_needed:[{plan_id,drug_name,dose_text}]}` |
| `POST /reminders/doses/{id}/action` | `{action:"taken|snooze|skip"}`. Snooze = +15 min, max 3 |
| `GET /reminders/adherence` | `?days=7` → `{taken,due,days}` (`due` counts doses whose time has passed) |

## Emergency (owner) (Member B)
| Method & path | Notes |
|---|---|
| `GET /guidance/conditions` | `[{key,display_name,headline,available:boolean}]`; only reviewed entries (or all when `SHOW_UNREVIEWED_GUIDANCE=true`) |
| `GET /emergency/profile` / `PUT` | Upsert; validates `headline_condition_key`; sets `profile_updated_at` |
| `GET /emergency/preview` | The exact public JSON for the owner's current profile (same serializer) |
| `GET /emergency/contacts`, `POST`, `PUT /{id}`, `DELETE /{id}` | Max 2; 409 on the third |
| `GET /emergency/qr` | `{active,created_at,last_scanned_at,scan_count,url,qr_png_base64}` (re-downloadable; audit `qr_downloaded` when the PNG is fetched via `?download=1`) |
| `POST /emergency/qr` | Creates if none |
| `POST /emergency/qr/rotate` | Deactivates the old token and returns the new `{url,qr_png_base64}` |
| `POST /emergency/test-alert` | Sends a `kind=test` alert (3/hour) |
| `GET /emergency/suggestions` | Pending `[{id,kind,payload,reason,created_at}]` |
| `POST /emergency/suggestions/{id}/approve` | Applies the change to the profile |
| `POST /emergency/suggestions/{id}/dismiss` | |

## Public emergency (**Public**, rate-limited) (Member B)
| Method & path | Notes |
|---|---|
| `GET /public/emergency/{token}` | Fixed model below; writes `emergency_viewed`; **never sends alerts** |
| `POST /public/emergency/{token}/scan` | Called once by the page's JS. Returns `{alert_event_id,status:"sent|partial|failed|cooldown|disabled|no_contacts",notified_at,contact_count}`. Sends the alert email (cooldown 10 min). No location of any kind |
| `POST /public/emergency/{token}/retry-alert` | Re-attempts only when the last status was `failed`; max 3 per QR per hour |

Public emergency model:
```json
{"first_name":"Neha","surname_initial":"K","age":26,
 "blood_group":"A+","blood_group_note":"Patient-reported. Not for transfusion decisions.",
 "headline":{"key":"epilepsy","title":"EPILEPSY","text":"May have a seizure without warning. Tell emergency services."},
 "allergies":[],"conditions":[{"label":"Epilepsy","guidance_key":"epilepsy"}],
 "medications":[{"name":"Levetiracetam","dose":"500 mg"}],
 "guidance":[{"key":"epilepsy","display_name":"Epilepsy","look_for":"...","do":["..."],"dont":["..."],"call_108_if":["..."],"reviewed":true}],
 "contacts":[{"name":"Suresh","relation":"Father","phone":"+91XXXXXXXXXX"}],
 "notes":"","emergency_numbers":{"general":"112","ambulance":"108"},
 "updated_at":"2026-11-12T10:00:00Z","entered_by":"patient"}
```

## Sharing (Member B)
| Method & path | Notes |
|---|---|
| `POST /shares` | `{label,record_ids[],expires_in_hours:24|168|720}`. Records must be the user's and confirmed. → `{id,url}` once |
| `GET /shares` | `[{id,label,record_count,created_at,expires_at,view_count,status}]` |
| `DELETE /shares/{id}` | Revoke |
| **Public** `GET /public/share/{token}` | `{first_name,age,expires_at,records[],lab_series[]}`; audit + view count |

## Audit (Access history)
`GET /audit?event_type=&from=&to=&page=` → `{items:[{id,created_at,event_type,actor_type,actor_label,details,ip_prefix,result}],...}`. `GET /audit/export.csv` (escape cells beginning with `= + - @`).

## Health
`GET /health` → `{status:"ok"}`.

## Cross-cutting
- Every owner list is filtered by the current user; foreign ids → 404.
- Every public endpoint writes its audit row in the same transaction as its read.
- Rate limits: login 5/min/IP, register 10/min; uploads 20/hour/user; handwriting reads 20/day/user (`HANDWRITING_DAILY_LIMIT`); precheck 60/hour/user; public 30/min/IP; test-alert and push-test 3/hour/user.
