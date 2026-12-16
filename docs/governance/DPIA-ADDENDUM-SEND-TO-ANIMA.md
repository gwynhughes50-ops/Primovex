# DPIA addendum — Send to Anima (scanned letters saved into the Anima folder)

Status: **Draft for the DPO and Dr Lane. Not approved. The feature is switched off and stays off for everyone but the Practice Manager (testing with made-up letters only) until this is agreed.**

## 1. What it does
A member of staff scans a paper letter on their phone with the Primovex guide-line camera (page by page). The pages are made into one PDF on the phone and sent to Primovex's Cloud Function, which holds it briefly. The Primovex desktop app on a designated work PC (kept switched on and signed in) saves the PDF into the **Send to Anima** folder on the shared drive (`S:\Send to Anima`), which Anima reads. The held copy is then deleted. Nothing is emailed.

## 2. Data
- **Content:** scanned clinical and administrative letters. These contain patient-identifiable and special-category data (health). Primovex does **not** read, extract, classify or index the content. No AI is used on it.
- **Kept after delivery (the log):** who sent it (staff name and id), when, number of pages, size, status (waiting / delivered / expired / failed), who delivered it, number of tries, and a short fixed error code. Never the letter, a file name typed by a person, or anything read from it. The file name in the folder is generated from the time (for example `Letter 2026-12-16 14-32 ab12.pdf`).

## 3. Where it is held and for how long
- Held as a PDF in Firebase Storage (path `anima_dropbox/`), with a record in Firestore (`anima_drop`). Neither is readable or writable by any signed-in user from the app: access is only through the Cloud Functions (verified by the rules attack suite, section 31d).
- Deleted as soon as the work PC reports the letter saved into the folder. A letter not picked up is deleted automatically after **48 hours** (hourly sweep) and marked expired. After five failed saves it is deleted and marked failed.
- **To confirm before approval:** the physical location of the Firebase Storage bucket (the Cloud Functions run in europe-west2, London; Firestore is the EU multi-region eur3; the bucket location has not yet been checked in the Firebase console) and the retention period for the log rows (currently kept, metadata only).

## 4. Safeguards
- The practice switch (Practice Admin > Module Access > Send to Anima) is **off by default**. The server checks the switch and the permission on every call, not just the screen.
- Two permissions: `anima.send` (scan and send) and `anima.deliver` (the work PC). Only the Practice Manager role has them by default.
- The desktop app can only save a PDF into the single folder chosen on that PC with the Windows folder picker, never overwrites a file, and the web page cannot name a path.
- The phone keeps the pages in memory only until they are sent (nothing stored on the phone). Sending needs a confirm step.
- A test page is sent into the folder first, with a warning that Anima will read it if it watches that folder.
- Every letter has a log entry showing who sent it, so a misdirected letter can be traced.

## 5. Risks to assess
| Risk | Mitigation | Owner |
|---|---|---|
| A letter is scanned in the wrong place or sent in error | Confirm step; log of who sent what; Anima/EMIS process applies after | To assess |
| A letter is held in the cloud longer than needed | Deleted on delivery; hourly sweep removes anything older than 48 hours | To assess |
| The work PC is off, so letters wait | Status visible to the sender; expiry rather than indefinite storage | To assess |
| Someone with the permission sends a non-letter | Log; permission limited; PDF/photo only | To assess |
| The shared folder is more widely readable than intended | Folder permissions on the shared drive are the practice's/IT's responsibility; confirm who can read it | IT / DPO |
| Storage location outside the UK | Confirm bucket location; EU/UK adequacy position | DPO |

## 6. Approval
Consult Dr Lane (Caldicott lead) and the DPO. Health Board rules on scanning and moving patient letters apply. Signatures: **Not yet obtained**.
