# 05: OCR Spec (the part that must actually work)

Scope: **printed English** prescriptions and lab reports (phone photos or scans/PDFs) are read **locally** with **Tesseract 5** via `pytesseract` + OpenCV. **Handwritten** documents are read by **Google Cloud Vision** (`DOCUMENT_TEXT_DETECTION`), only with the patient's consent for that upload (section 10). Any document can also be entered by hand with assisted manual entry. No other cloud OCR or AI service.

## 0. About "training" the OCR
You do **not** train Tesseract. It is already trained on printed text. What makes it work on *your* documents is:
1. **Preprocessing** (cleaning the image before OCR), which is where most gains come from.
2. **Layout-aware parsing** (turning noisy text into structured fields).
3. **Dictionaries** (drug-name list, lab-test aliases) to correct near-misses.
4. **An evaluation set with the correct answers**, so every change is measured, not guessed.
5. **Honest confidence**: when unsure, flag the field so the patient checks it. A *flagged wrong value is fine; a confident wrong value is the real failure.*

Your real sample documents are the **evaluation set** and the source of parsing rules, not training data. Keep them out of git (put them in `/samples_private/`, in `.gitignore`) and remove personal identifiers if they will be shared with the team.

## 1. Setup
- Install the **Tesseract 5 binary** (Windows: UB-Mannheim installer, then set `TESSERACT_CMD` in `.env`; Linux: `apt install tesseract-ocr`; Mac: `brew install tesseract`). Language `eng`. Verify with `tesseract --version` at startup and fail loudly if missing.
- Python packages: `pytesseract`, `opencv-python-headless`, `numpy`, `Pillow`, `pymupdf` (PDF → text/images, no poppler dependency), `rapidfuzz`, `python-dateutil`, `google-cloud-vision` (handwriting only, section 10).
- Package layout: `backend/app/ocr/` with `pipeline.py`, `preprocess.py`, `engine.py`, `classify.py`, `parse_prescription.py`, `parse_lab.py`, `dictionaries.py`, `confidence.py`, `quality.py`, `handwriting.py`, `schema.py`, `cli.py`. The `eval/` folder sits next to it.

## 2. Pipeline
```
input bytes → validate → pages (images) → preprocess → OCR (words+boxes+conf)
→ classify doc type → parse fields → fuzzy-match dictionaries
→ confidence scoring → flag → structured result (schema in 04_API.md)
```

### 2.1 Input handling
- PDFs: first try the **text layer** with PyMuPDF (`page.get_text("words")`). If a page has ≥30 words, use it with confidence 1.0 for those words (born-digital lab reports are common and need no OCR). Else rasterise at 300 DPI and OCR.
- Images: open with Pillow, apply EXIF orientation, convert to RGB, discard if smaller than 600 px on the short side ("image too small" message).
- Max 10 pages; process the pages in order.
- **Quality pre-check** (`quality.py`, also exposed as `POST /documents/precheck`, runs in <1.5 s on the first page, with no OCR): compute on a downscaled grayscale copy
  - blur: variance of the Laplacian < 80 → `blurry`;
  - darkness: mean brightness < 70, or glare: >8% of pixels at 250+ → `dark` / `glare`;
  - size: short side < 600 px → `small`;
  - cut-off: no margin of background on 2+ sides and the text touches the image border → `cut_off`;
  - skew: estimated angle > 15° → `skewed` (informational; the pipeline auto-corrects up to 15°).
  Thresholds are config constants to tune on your samples. A failed check never blocks the upload; the UI offers Retake / Choose another / Use anyway.

### 2.2 Preprocessing (`preprocess.py`)
Apply in this order, and keep each step switchable for the experiments:
1. Resize: scale so the page width is about 2000 px (up if smaller; never above 3000).
2. Grayscale.
3. Illumination correction: divide by a large Gaussian blur background (removes shadows and uneven lighting).
4. Denoise: `cv2.fastNlMeansDenoising(h=10)` (light, so thin strokes aren't destroyed).
5. Deskew: estimate the angle from the text lines (threshold → `cv2.minAreaRect` over the foreground coordinates, or Hough lines); correct angles up to ±15°. Also try 90°/180° rotation detection via Tesseract OSD (`--psm 0`), applied only when OSD confidence is high.
6. Binarise: adaptive Gaussian threshold (block size 31, C 15) or Sauvola; also produce an Otsu variant.
7. Optional: page-border/perspective crop for phone photos taken at an angle (find the largest quadrilateral contour; if found with area >40% of the image, apply a perspective warp; otherwise skip).
Return the processed image plus the transform info so the boxes can be mapped back to the **original** image for the review screen overlay.

### 2.3 OCR engine (`engine.py`)
- Call `pytesseract.image_to_data(img, lang="eng", config=cfg, output_type=DICT)` and build word records `{text, conf (0–100), left, top, width, height, block, par, line}`; drop words with conf < 0 or empty text.
- Try configs `--oem 1 --psm 6` (uniform block, good for prescriptions) and `--oem 1 --psm 4` (columns, good for lab tables). Run both on the best preprocessing variant and keep the result with the higher **mean confidence × word count** score. Add `-c preserve_interword_spaces=1`.
- Group words into **lines** by (block, par, line) and sort by `top`, then `left`. Then merge lines whose vertical centres are within 0.6 × the median line height (fixes split lines).
- Timeout 60 s per page; on a timeout mark the page failed and continue.

### 2.4 Document classification (`classify.py`)
Score by keyword hits (case-insensitive, fuzzy ≥88):
- Prescription cues: `Rx`, `Tab`, `Cap`, `Syp`, `Inj`, `Dr.`, `OD`, `BD`, `TDS`, `after food`, `Sig`, `Advice`, a dose pattern (`\d+\s?(mg|mcg|ml)`) with a frequency pattern (`\d-\d-\d`).
- Lab cues: `Reference`, `Range`, `Result`, `Units`, `Specimen`, `Sample`, `Haemoglobin|Hemoglobin`, `HbA1c`, `Glucose`, `Creatinine`, `Lipid`, `CBC`, `Pathology`, `Laboratory`, and at least 3 lines matching a test-row pattern.
Choose the higher score; if both are low (<3) the type is `unknown` → the UI asks the user to pick. If the user chose a type, trust it.

### 2.5 Prescription parsing (`parse_prescription.py`)
**Header:**
- Date: regexes for `dd/mm/yyyy`, `dd-mm-yyyy`, `dd.mm.yyyy`, `dd Mon yyyy`, `Mon dd, yyyy`; parse with `dayfirst=True`; reject dates in the future or before 1990; if multiple, prefer the one nearest a "Date" label, else the top-most.
- Doctor: a line matching `^(Dr\.?|Doctor)\s+[A-Z][A-Za-z\.\s]+` near the top (first 25% of the page) or before "Reg. No"/"MBBS|MD|MS".
- Clinic/hospital: the biggest/top line with `Clinic|Hospital|Centre|Center|Nursing Home|Medical`.
- Patient name (kept internally for a mismatch warning only, not stored as a field): after `Name|Patient|Pt`. If it doesn't fuzzy-match the account name (token-set ratio < 60), add the warning "This prescription may belong to someone else."

**Medicine lines:** find lines after the `Rx`/numbering that look like medicines. A line is a medicine candidate if it matches either:
- `^\s*(\d+[\.\)]\s*)?(Tab|Tablet|Cap|Capsule|Syp|Syrup|Inj|Injection|Oint|Drops?|Gel|Cream)\.?\s+(?P<name>[A-Za-z][A-Za-z0-9\-\s]+?)(\s+(?P<strength>\d+(\.\d+)?\s?(mg|mcg|µg|g|ml|IU|%)))?`
- or the top dictionary fuzzy match (≥85) among the first 1–3 tokens.
Extract from the same line plus the continuation line directly below it (indented or lacking a bullet):
- Strength: `\d+(\.\d+)?\s?(mg|mcg|µg|g|ml|IU|%)(/\d+\s?ml)?`
- Frequency: `\b[0-3]\s?[-–]\s?[0-3]\s?[-–]\s?[0-3](\s?[-–]\s?[0-3])?\b` (normalise the dashes), or the codes `OD|QD|BD|BID|TDS|TID|QID|HS|SOS|PRN|STAT` → a map to text (OD = once daily, BD = twice daily, TDS = thrice daily, QID = four times daily, HS = at bedtime, SOS = if needed), or common natural-language instructions ("twice daily", "two times a day", "once a day", "three times daily", "at bedtime", "as needed"). Natural-language daily frequencies use the review UI's numeric convention (`1-0-0`, `1-0-1`, `1-1-1`); bedtime and as-needed use `HS` and `SOS`.
- Duration: `(x|for)\s*\d+\s*(days?|d|weeks?|wks?|months?)` or `\d+\s*(days?|weeks?)`.
- Timing: `before food|after food|with food|empty stomach|bedtime|morning|night` (map OCR variants by fuzzy ≥85).
- Form: from the prefix (Tab → tablet, etc.).
Never invent a missing field. Missing optional fields have an empty value, `status: "not_specified"`, null confidence and no review flag. Missing required fields (drug name, strength) have `status: "needs_review"` and remain flagged; they must be supplied before confirmation.

**Drug correction:** take the extracted name, strip the dose and the form words; match with RapidFuzz `process.extractOne(name, all_names_and_brands, scorer=fuzz.WRatio)`.
- score ≥ 92 → accept the dictionary spelling, confidence from OCR only;
- 75 ≤ score < 92 → keep the OCR value, set `suggestion` to the match, **flag**;
- < 75 → keep the OCR value, **flag** as "Not in drug list" (many valid brands won't be in the CSV).
Never replace the text silently when the match is < 92.

### 2.6 Lab report parsing (`parse_lab.py`)
- Locate the table region: the lines between a header containing (`Test|Investigation|Parameter`) and (`Result|Value`) and the footer (`End of report|Interpretation|Note|Page`). If there is no header, process all lines.
- A **test row** pattern (after normalising spaces): `^(?P<test>[A-Za-z][A-Za-z0-9 \(\)\-/%\.,]+?)\s+(?P<value>[<>]?\d+(\.\d+)?)\s*(?P<flag>[HLhl*]|High|Low|Critical)?\s*(?P<unit>[A-Za-z%µ/\^0-9\.]+(?:/[A-Za-z0-9µ\.]+)?)?\s*(?P<ref>(\d+(\.\d+)?\s?[-–]\s?\d+(\.\d+)?)|([<>]=?\s?\d+(\.\d+)?))?\s*$`. If a row doesn't match, fall back to **column clustering**: use word x-positions (from the OCR boxes) to split into columns by the header's column x-ranges.
- Normalise the test name through `lab_tests.csv` aliases (fuzzy ≥88) → `test_key`; unknown names are kept as-is with `test_key = null` (still listed, but no trend chart).
- Values: fix common OCR confusions **only in numeric fields**: `O→0`, `l/I→1`, `S→5`, `B→8`, `,→.` between digits. Reject values failing `float()`; flag them.
- **Sanity ranges per test** (from the csv `plausible_min/max`): a value outside the plausible physiological range (e.g., Hb 78 g/dL) → flag as a likely misread; this is the best defence against dropped decimal points.
- Reference range: parse the printed range; if absent, use `default_ref_*` and mark `ref_text` "default range".
- Flag: compare the value to the range → `low/high/normal`; if the report printed H/L, use it; if they disagree, flag the field.
- Sample/report date: label-based (`Collected|Sample Date|Reported|Date`), prefer the collection date.

## 3. Confidence and flagging (`confidence.py`)
For each extracted field: `ocr_conf = mean(word_conf)/100` over its words (1.0 for text-layer words). A field absent from the source has null confidence, not zero.
`confidence = ocr_conf × parse_factor`, where `parse_factor` is: 1.0 if the strict regex matched; 0.85 if only a fallback matched; 0.7 if inferred from position; for drug names: also `min(…, dict_score/100)` when the dictionary score is <92.
Every field has a status: `extracted` for a confident identified value, `needs_review` for an uncertain/incorrectly parsed value or a missing required value, and `not_specified` for absent optional information. **Flag a field if** any of the following hold: confidence < **0.80**; a required field is missing; the numeric sanity check fails; value vs the printed flag disagree; a drug name isn't matched ≥92; the date is ambiguous (day ≤ 12 and month ≤ 12 with a different parse as month-first, and no month name). Missing optional fields are not flagged.
The threshold is a config constant `FLAG_THRESHOLD = 0.80`, to be tuned with the evaluation harness so that the **silent error rate** (wrong but unflagged) is under 2%.
Everything starts unconfirmed. Even if nothing is flagged, the patient presses **Confirm record**.

## 4. Output
The schema in `04_API.md`. Boxes: union of the word boxes for the field, normalised against the **original** page image. Do **not** persist the raw OCR words or full text. Keep them in memory for the request only. They are written to `documents.ocr_debug_json` only when `DEBUG_OCR=true` (development), and never in demos or deployment.

## 4a. Data minimisation (what to keep and what to throw away)
Scanned documents contain a lot we must not store or show: patient address, phone numbers, ID numbers (Aadhaar, MRN, bill/barcode numbers), insurance details, signatures, barcodes/QR on the page, advertising text, fee/billing lines, free-text clinical notes we didn't ask for.
- **Whitelist, not blacklist.** The parser emits only these fields: prescription header (`record_date`, `doctor_name`, `clinic_name`); prescription items (`drug_name`, `strength`, `form`, `frequency`, `duration`, `timing`); lab header (`report_name`, `lab_name`, `sample_date`); lab rows (`test_name`, `value`, `unit`, `ref_range`, `flag`). **Anything else is dropped** and never reaches the database, the API response or the logs.
- The patient's name is used **transiently** for the "may belong to someone else" warning (token-set ratio against the account name) and is then discarded.
- Lines that look like phone numbers, 10+ digit IDs, email addresses or addresses are excluded from the parse input before field extraction (so they can't be mis-read as doses or values).
- The review screen shows only whitelisted fields; the original image remains encrypted in storage (or is deleted by the user).
- Test: a pytest that runs the pipeline on a synthetic document containing a fake address, phone, ID number and an advertising line, and asserts that none of those strings appear anywhere in the result JSON or the stored `records.fields`.

## 5. Failure handling
- No text found/mean conf < 40 → `failed`, "We couldn't read this document", with tips; offer manual entry.
- Tesseract missing/crash → `failed` with an internal error code; log without content.
- Partial success: return what was found plus warnings (e.g., "2 lines could not be read").

## 6. Evaluation harness (build this FIRST)
Folder `backend/app/ocr/eval/`:
- `samples/<name>.(jpg|png|pdf)` and `samples/<name>.truth.json` with the correct fields (same schema as the output, values only).
- `python -m app.ocr.eval run --set samples [--variant noprep|basic|full]` runs the pipeline and prints a table:
  - Document-level: type classification accuracy.
  - Field-level exact match (after normalisation: lowercase, collapse spaces, canonical dose and frequency format) for: drug_name, strength, frequency, duration, test_name, value, unit, ref range, date, doctor.
  - Numeric lab values: exact match; (a dropped decimal or digit counts as an error).
  - **Flag quality**: precision/recall of flags against actual errors, and the **silent error rate** = wrong fields not flagged ÷ all fields.
  - Time per page.
- `--diff` prints for each failing field: expected vs got, confidence and the OCR raw line, so you can see *why* and fix the rule.
- Keep a `results/<date>.json` file per run to compare runs and show progress in your report.

**Dataset:** the real samples you have (as many as possible; aim for 20+ across different labs/clinics/photo conditions) + synthetic ones (see `06`). Write the truth files by hand for the real ones (this takes time; that is the real work of "making OCR work"). Include some deliberately hard ones: tilted photo, shadow, low light, creased paper, small font, a stamp over the text.

**Targets (on printed documents, decent photo or scan):**
| Metric | Target |
|---|---|
| Doc type classification | ≥ 95% |
| Drug name (after correction) | ≥ 90% |
| Strength / frequency | ≥ 90% / ≥ 85% |
| Lab test name | ≥ 95% |
| Lab numeric value | ≥ 95% on scans/PDFs, ≥ 85% on phone photos |
| Silent error rate (wrong and not flagged) | < 2% |
| Time per page | < 10 s on a laptop CPU |
Report what you actually reached; stating honest numbers in your report is better than inflated ones.

## 7. Improvement loop (how to make it better over time)
1. Run the eval → look at the `--diff` for the top failure patterns.
2. Fix the cause in order: image quality (preprocessing) → line grouping → parsing rule → dictionary → threshold.
3. Re-run, check that the old cases did not regress, and commit with the metrics in the message.
4. Add a new real failing document to the set each time you find one in the wild.
5. If a particular lab's format keeps failing, add a **template profile** (column x-ranges, labels) for it, selected by a keyword in the header (e.g., the lab name). Keep these in `profiles/*.yaml`.
6. Optional later: a second engine (e.g., PaddleOCR) used only when the mean confidence < 0.7, with the result merged by the higher-confidence word. Do **not** add this before the base pipeline meets targets.

## 8. What the agent must NOT do
Don't call any external OCR/AI API **except Google Cloud Vision for handwritten documents the patient consented to**; don't auto-confirm records; don't silently "fix" drug names below 92 match; don't hard-code test outputs for the sample files; don't skip the evaluation harness; don't hide low-confidence fields.

## 9. Dictionaries (create these files; the agent may expand them but flag anything it adds from memory for human review)
- `data/drugs.csv`: start with 150–300 common Indian generics and brands (metformin, glimepiride, amlodipine, atorvastatin, telmisartan, pantoprazole, paracetamol, azithromycin, amoxicillin-clavulanate, cetirizine, levothyroxine, aspirin, clopidogrel, etc.). A medically reviewed source is better than the model's memory: build it from a public list (e.g., a drug-names list from open data) and have a team member spot-check.
- `data/lab_tests.csv` columns: `test_key, display_name, aliases, default_unit, default_ref_low, default_ref_high, plausible_min, plausible_max, sex_specific`. Start with: Haemoglobin (Hb), HbA1c, Fasting/Random/PP Glucose, Total Cholesterol, LDL, HDL, Triglycerides, Creatinine, Urea, Uric acid, TSH, T3, T4, WBC, RBC, Platelets, ALT (SGPT), AST (SGOT), Vitamin D, Vitamin B12, Sodium, Potassium. **Reference ranges shown to patients come from the report itself wherever possible; defaults are only a fallback and must be labelled "default range".**

## 10. Handwriting (Google Cloud Vision) and assisted manual entry

### 10.1 When it is used
- Only when the patient picks **Handwritten** on upload, or clicks **Try as handwritten** after a printed read failed (mean confidence < 40, or nothing parseable). **Never automatically**, never for documents chosen as printed, and never without the consent tick for that upload (`documents.handwriting_consent_at` is set, and the audit event `handwriting_sent` is written with the page count only).
- Everything else about the document flow (review, confirm, reminders, timeline) is identical to printed documents.

### 10.2 What is sent
- The page image(s) only: orientation fixed, EXIF stripped, longest side ≤ 2000 px, JPEG ≤ 4 MB each, **at most 5 pages**. No names, no account data, no filenames.
- Call `ImageAnnotatorClient.document_text_detection(image, image_context={"language_hints": ["en"]})`. Credentials come from a service-account file referenced by `GOOGLE_APPLICATION_CREDENTIALS`; the file is never committed.
- Needs a Google Cloud project with the Vision API enabled and billing attached. Google offers a monthly free allowance for this feature, but **check the current pricing page and set a small budget alert** before the demo.
- Timeout 30 s per page. Use light preprocessing only (orientation, resize). **Do not binarise or denoise** handwriting; it hurts recognition.

### 10.3 Pipeline
1. Convert the response words (text, bounding polygon, word confidence) into the **same word records** the Tesseract path produces (`{text, conf 0–100, left, top, width, height, line}`), with boxes normalised against the original page.
2. Group into lines and run the **same classifier and parsers** (`parse_prescription.py`, `parse_lab.py`) with handwriting tolerance switched on: `Tab/T./Cap` variants, `Rx` variants, dose and frequency patterns (`1-0-1`, `BD`, `OD`, "twice daily"), and a **lower fuzzy threshold for suggestions (≥ 75)**.
3. Drug names are **never auto-accepted**: show the OCR text, plus a "Did you mean …?" suggestion whenever the drug list has a match ≥ 75.
4. The same whitelist and data-minimisation rules as section 4a apply. Do not store the Vision response; keep it in memory for the request only (`DEBUG_OCR=true` development exception, as before).

### 10.4 Flagging (stricter than printed)
- For handwritten documents **every extracted field is `flagged:true`**, whatever its confidence. Reported `confidence` is capped at **0.79** so the UI never shows a handwritten value as "sure". Missing optional fields remain `not_specified` and are not flagged.
- The review screen shows the banner "Handwriting reading is less accurate. Please check every field."
- `PUT /documents/{id}/confirm` requires `checked_all:true` for handwritten documents.
- Reminders created from a handwritten prescription show the extra line "This came from handwriting. Please check the doses."

### 10.5 Failure and fallback (the user is never stuck)
Cloud Vision error, timeout, quota or daily limit reached (`HANDWRITING_DAILY_LIMIT`, default 20 per user per day), no internet, missing credentials, or `ENABLE_HANDWRITING=false` → the document switches to `ocr_method=manual` with the message "We couldn't read the handwriting. Enter it here with the photo beside it." and opens **assisted manual entry**.

### 10.6 Assisted manual entry
Available for any document (also the right choice for very messy handwriting). The photo sits beside a form with the same fields as the review screen, drug-name autocomplete from `drugs.csv`, frequency presets (1-0-0, 1-0-1, 1-1-1, at night, as needed) and **Add medicine**. It uses `POST /documents/{id}/manual` and then the normal confirm call. It needs no external service and works offline from Google.

### 10.7 Feasibility test (Member A, Day 1: do this before building the module)
1. Collect 10 real handwritten prescriptions with names and phone numbers covered.
2. Write a small script that sends each to Cloud Vision `document_text_detection` and prints the text with confidences.
3. Count by hand how many drug names, doses and frequencies are right, and how many appear in the top 3 suggestions from the drug list.
4. **Decision:** if drug-name suggestions are right (top 3) on fewer than about 40% of samples, keep handwriting as a "beta" and make assisted manual entry the main handwritten path, and say so in the report. Otherwise build the module as specified.

### 10.8 Evaluation for handwriting
- A separate set `eval/samples_handwritten/` (15 to 20 real samples with `.truth.json`, de-identified, git-ignored). Run with `--set samples_handwritten`.
- Report: drug name exact and in top-3 suggestions, dose, frequency, duration, and time per page. **Informational targets on neat handwriting:** drug name in top-3 ≥ 60%, dose ≥ 70%, frequency ≥ 60%. Messy doctor handwriting will be lower, and the report states the real numbers.
- To avoid repeated paid calls, the eval cache stores raw responses locally (`eval/.cache/`, git-ignored, **de-identified or synthetic samples only**, development only).

### 10.9 What the agent must NOT do
Don't send printed documents to Cloud Vision; don't send anything without the per-upload consent; don't store the raw Vision response or the image outside the encrypted upload store; don't skip the flag-everything rule; don't auto-confirm or auto-create reminders from handwriting; don't commit credentials; don't add other cloud OCR services.
