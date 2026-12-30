# MyFeeDesk — Backup Limitations & Recovery Procedures

> **Status:** Operational runbook for staging and future production use. **Do not assume free-tier managed backups exist or are restorable without verifying the actual Supabase project plan.**

---

## 1. Owner-Reported Staging Backup Status (Separate from Repo Verification)

> **Source:** Owner-reported hosted staging activity (not independently verified by CI or automated agent access).

- **Staging cutoff:** Hosted staging through migration `00400` (`20261224000400_account_settings.sql`), running **PostgreSQL `17.12`**.
- **Application backup completed:** Encrypted logical dump covering `public` + `fee_private` schemas.
- **Local restore rehearsal:** Passed using the `public` + `fee_private` application dump.
- **Logo backup:** Separate institute logo backup prepared outside the SQL dump.
- **Still UNVERIFIED (blocks full production DR sign-off):** Complete `auth.users` / Auth recovery, end-to-end Storage object restore, effective hosted grants/owners audit, and full hosted disaster-recovery cutover.
- **Migration gate:** No authorization exists for further hosted migrations (`000500`–`000900`).

---

## 2. Current Backup Limitations (Honest Assessment)

1. **Supabase Free tier:** Do **not** assume automated daily managed backups or Point-in-Time Recovery (PITR) are enabled or downloadable. Verify actual retention and download settings in the Supabase dashboard before onboarding real institutes.
2. **What a `public`-schema logical dump EXCLUDES:**
   - **`auth.users` and Auth identities** (passwords, MFA/session state, confirmation timestamps).
   - **`fee_private` schema**, which contains critical operational state:
     - `fee_private.student_numbers` (per-institute `STU-XXXX` counters)
     - `fee_private.idempotency_requests` (student lifecycle retry fingerprints)
     - `fee_private.financial_idempotency_requests` (fee/payment/refund retry fingerprints)
     - `fee_private.receipt_numbers` _(PR #19, per-institute per-FY `RCP-YYYY-YY-00001` counters)_
     - `fee_private.refund_numbers` _(PR #19, per-institute per-FY `RFD-YYYY-YY-00001` counters)_
   - **Supabase Storage objects** (e.g., private institute logos `<institute_id>/logo.png` in PR #10).
   - **Receipt PDFs:** Intentionally **not stored** anywhere; receipts are regenerated on demand from immutable `public.receipt_snapshots`.
3. **Never prune idempotency tables independently:** Removing rows from `fee_private.idempotency_requests` or `fee_private.financial_idempotency_requests` allows old retried requests to be processed as brand-new admissions, charges, or payments.

---

## 3. Backup Targets (Before Real Customer Data)

- **RPO target:** At most **24 hours** (daily encrypted off-site backups), plus a **fresh snapshot immediately before every migration**.
- **Retention target:** **7 daily** + **4 weekly** encrypted off-site copies with restricted access.
- **Verification cadence:** Perform **one isolated restore drill quarterly** into a fresh disposable project/cluster.

---

## 4. Application-Only Logical Snapshot (Reference Procedure)

Run only with owner approval from a trusted machine inside an **encrypted directory outside the repository**:

```sh
umask 077
: "${SAFE_DIR:?Choose an encrypted backup directory outside the repo}"
snapshot="$(mktemp -d "$SAFE_DIR/myfeedesk.XXXXXXXX")"
npx supabase@2 db dump --linked --data-only --schema public --file "$snapshot/public_data.sql"
npx supabase@2 db dump --linked --data-only --schema fee_private --file "$snapshot/fee_private_data.sql"
git rev-parse HEAD > "$snapshot/revision"
npx supabase@2 migration list --linked > "$snapshot/migrations"
```

> **Note:** Also record row counts per table and verify whether `auth` schema / Storage objects are covered by a provider snapshot. Never commit snapshots to Git or store them unencrypted on shared drives.

---

## 5. Recovery Procedures

### Preferred: Provider Snapshot Restore

1. Restore the provider snapshot into a **new isolated Supabase project** — **never** overwrite the source project during recovery.
2. Verify `supabase_migrations.schema_migrations` matches the expected deployed commit.
3. Verify RLS policies, `fee_private` exclusion from Data API exposed schemas, and Storage buckets/objects.
4. Run read-only integrity checks (see Section 6) before authorizing cutover.
5. Keep the old project intact until recovery is verified and cutover is approved.

### Fallback: Logical Restore Into a Fresh Target

1. Restore matching `auth.users` UUIDs first (using a supported provider export/migration path).
2. Apply the exact recorded schema migrations (`000100` → deployed version) on the fresh target.
3. Reconcile seeded `subscription_plans` catalog rows (Free **49**, Starter **250**, Growth **750**).
4. Using a trusted database operator, temporarily disable append-only/audit triggers **only during the isolated import**, load `public` and `fee_private` data in foreign-key order, and **immediately re-enable all triggers**.
5. Restore private Storage objects (institute logos) matching `<institute_id>/logo.png`.

### Schema Mistakes (Forward-Only Rule)

- **Never run `supabase db reset` on staging or production with real data.**
- **Never edit previously applied migration files.**
- **Never permanently delete financial transactions.**
- Fix schema or data issues strictly via a new **forward corrective migration** tested locally on populated legacy upgrade + forced rollback fixtures.

---

## 6. Post-Restore Integrity Checklist

Before re-enabling traffic:

1. Exact row counts match across `institutes`, `institute_memberships`, `institute_subscriptions`, `academic_sessions`, `classes`, `batches`, `students`, `student_enrollment_events`, `fee_charges`, `payments`, `payment_allocations`, `receipt_snapshots`, `student_credit_ledger`, `payment_refunds`, `audit_logs`, and `financial_audit_logs`.
2. `fee_private` counters (`student_numbers`, `receipt_numbers`, `refund_numbers`) are `>=` maximum existing issued codes per institute/FY (note: allocators also skip existing codes if needed, but counters must not rewind).
3. `fee_private.idempotency_requests` and `fee_private.financial_idempotency_requests` are intact.
4. `get_financial_reconciliation(institute_id)` reports `is_balanced = true` for every active institute _(after `000800`)_.
5. Active student counts remain within plan limits (**49 / 250 / 750**) and foreign-key constraints validate cleanly.
6. Two-institute Auth isolation test passes with real non-admin/admin tokens and `fee_private` remains unexposed.
7. Storage logo download succeeds only for the owning institute's authenticated member.

---

## 7. Local Upgrade & Rollback Evidence

Every database phase ships a read-only preflight script and populated two-institute upgrade + forced transactional rollback test run on **PostgreSQL 18 and PostgreSQL 17** in CI:

- `000500`: `supabase/verification/preflight_05b1.sql` + `supabase/tests/upgrade.sh`
- `000600`: `supabase/verification/preflight_04b1.sql` + `supabase/tests/upgrade_04b1.sh`
- `000700`: `supabase/verification/preflight_06b1.sql` + `supabase/tests/upgrade_06b1.sh`
- `000800` _(PR #19)_: `supabase/verification/preflight_06b2.sql` + `supabase/tests/upgrade_06b2.sh`
- `000900` _(PR #20)_: `supabase/verification/preflight_06b3.sql` + `supabase/tests/upgrade_06b3.sh`
