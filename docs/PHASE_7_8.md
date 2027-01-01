# Finance Tracker V2 — security and bulk expense import

## Phase 7: security hardening
- Approved-account gate on finance tables, financial RPCs and private storage.
- Authenticator TOTP enrollment and challenge before opening the workspace; 15-minute inactivity sign-out in the browser.
- Existing company images use authenticated storage downloads. Newly uploaded logo/signature references are storage paths, not public URLs. Legacy references are resolved without rewriting existing settings. PDF and print embed authenticated image content.
- Restrictive storage policies and browser security headers. No new mandatory audit log.
- The migration is additive and preserves financial records and existing storage objects.

## Phase 8: expenses
Download the Excel template with account and category dropdowns, or CSV template. Fill transaction date, account, INR amount, category, payee, optional reference, and notes. Maximum 200 expense rows/2 MB per file, using the template column order. Use actual transactions on or after the account opening date. Review validation results, correct invalid/duplicate rows, then confirm the whole batch. Imports are atomic, retain stable request IDs when retrying, and update the same ledger used by manual entries. Attach receipts individually from the expense register afterward. Export the filtered active expenses to Excel; the existing CSV export remains available. A genuine matching separate transaction can be manually recorded after review.

## Release gate (not a production deployment)
1. Take a fresh database and storage backup, test restoration in an isolated environment, and confirm current data and owner account membership. Do not upload live customer data to test infrastructure.
2. Apply the two migrations in order on an isolated Supabase project restored from a safe test fixture. The Phase 7 migration initially preserves existing approved users and stages database MFA enforcement, to avoid locking owners out before enrollment. Review and explicitly approve the intended owners, and configure managed Auth to disable self-service registration and set appropriate rate limits and password/security settings before release.
3. Deploy the new UI only to isolated UAT. Confirm owner sign-in/MFA enrollment, second sign-in challenge, signed-in asset view/download/print, unauthorized-user denial, account/expense data, duplicate and retry behavior, real Excel/CSV imports, mobile layout and timeout. Confirm recovery process for lost authenticator; do not assume access can be recovered without administrative assistance.
4. After users have enrolled and verified access, set the database MFA enforcement flag under controlled administrative access, then test that AAL1 is rejected and AAL2 succeeds. Verify this again in production after release. The UI gate is not a replacement for the database flag. Arrange deployment and image-storage migration in the same maintenance window: existing versions of the UI cannot display private images.
5. Confirm browser security headers on the target domain, storage ACLs, no unexpected public signup, no unintended public access, backup schedule, credential rotation and repository visibility. Review platform security advisors and audit production dependencies before release. Do not merge or migrate production until approved.

## Validation on synthetic data
- Typecheck, lint, Vite build, 65 Node/PostgreSQL regression tests passing.
- Independent spreadsheet validation with openpyxl: template/dropdowns, numeric INR, and string cell safety.
- npm production dependency audit reported zero known vulnerabilities in this run; this is not a comprehensive security audit.
- Browser regression scripts updated; Phase 7/8 mock browser smoke added. Browser launch unavailable on the development runner. Browser UAT and real platform security settings remain pending.
