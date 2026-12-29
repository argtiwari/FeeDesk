# MyFeeDesk database guide

## Structure and access

The website and demo continue to use static data. Only the SQL migrations in `supabase/migrations` belong on Supabase. Keep `fee_private` out of the Data API exposed schemas. After 00500 all eleven public tables have RLS and explicit grants. Anonymous users have no access.

| Table                   | Relationship and policy                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| institute_applications  | One per confirmed applicant. Own status only. See [manual provisioning](onboarding.md).                                                       |
| profiles                | One per Auth user, keyed by auth.users.id. Users can read their own profile and edit only their name and mobile.                              |
| institutes              | Root of each tenant. Active members can read. Active admins with a current term can update settings.                                          |
| institute_memberships   | One role per institute and profile. Admins see the roster. Accountants see their own active membership.                                       |
| subscription_plans      | Shared read-only catalog for authenticated users. Change through reviewed migrations.                                                         |
| institute_subscriptions | One current plan per institute. Active members can read it.                                                                                   |
| academic_sessions       | Dated or ongoing enrollment within an institute.                                                                                              |
| classes                 | One parent institute and session. Optional monthly default in integer paise.                                                                  |
| batches                 | Belongs to a class in the same institute and session.                                                                                         |
| students                | Each belongs to a batch in the same institute. The UUID and case-insensitive institute student code stay fixed. Deactivate to retain history. |
| audit_logs              | Admins read their institute's events. Triggers and the privileged logo audit function append records.                                         |

Active admins manage the hierarchy through RPCs and can admit and edit students through RPCs. Active accountants can read the hierarchy and roster and admit active students. They cannot edit or deactivate students, manage sessions or batches, or change memberships or subscriptions. Neither can delete records or change tenant keys. The private membership helper uses auth.uid() and the live membership row. Suspension removes tenant access on subsequent requests. The catalog and the caller's own profile remain independent of membership.

For future provisioning, a trusted operator creates the institute and subscription, creates a profile for an existing Auth user, then creates and approves a pending membership. Use one transaction for related writes. The service role can provision these records and change membership status, role or plan. It has no direct grants on students, sessions, batches or audit logs. It bypasses RLS and can appoint admins, so never give that key to a human platform-owner account, browser or static build. A future owner interface should call narrowly authorized operations. No platform role automatically gains tenant access.

Audit rows capture the entity, key, time, operation, Auth actor when available and relevant plan, membership or active state. Privileged work without a user subject has a null actor. Logs omit names and phone numbers. This is operational history, not a full row backup. Database owners remain trusted.

## Admissions and imported codes

Omit student_id or supply NULL for STU-0001, STU-0002 and so on. Codes grow beyond four digits. Each institute has an independent, locked row in fee_private.student_numbers. Imports and automatic admissions share the lock. Supplied codes retain their spelling. Automatic numbering skips existing codes regardless of case or active status. A failed transaction rolls back its allocation.

Import existing codes before automatic admissions when possible. A conflicting explicit code fails with 23505. Resolve that conflict without overwriting the existing student. Include both institute_id and the internal UUID id when referencing students from future tables. The composite unique constraint supports tenant-safe foreign keys.

## Subscription terms and renewal

Only trusted provisioning can write terms. Free uses billing_interval = free and no expiry. Starter and Growth require monthly or yearly billing and a finite expires_at strictly later than the finite starts_at. Supply explicit timestamps with offsets. The interval labels the commercial arrangement and an operator supplies the actual end date.

Member writes to students and the hierarchy require active status and a statement time at or after the start and strictly before any expiry. Suspended, explicitly expired and future terms are read-only. The stored status does not change automatically. Evaluate dates even if it still says active. Existing membership-based reads remain available for future export. Expiry never deletes data or automatically switches plans.

A trusted operator renews by setting plan_code, billing_interval, status, starts_at and expires_at together. Extend the expiry while retaining the current start for early renewal to avoid a gap. For a lapsed term, set the new start and expiry and restore active status. Normal capacity checks still apply. Inserts and term changes append previous and new terms to audit_logs as JSON text, excluding internal quota revisions. Earlier plan-only history is plain text. No scheduler or billing service runs.

## Capacity and queries

| Plan    | Active students | Admins | Accountants | Monthly paise | Yearly paise |
| ------- | --------------: | -----: | ----------: | ------------: | -----------: |
| Free    |              49 |      1 |           0 |             0 |            0 |
| Starter |             250 |      1 |           1 |         49900 |       499900 |
| Growth  |             750 |      1 |           3 |         99900 |       999900 |

Activating a seat or student updates the institute's subscription revision in the same transaction. This serializes allocations and downgrades per institute. The trigger counts actual active records each time. The revision is never used as a balance. Violations abort with SQLSTATE 23514. Retry the full transaction on serialization failure or deadlock with bounded backoff. Before lowering catalog limits in a migration, lock affected subscriptions, check existing usage and revalidate by updating their revisions. Keep marketing prices in sync separately.

Use timestamptz for instants. Admission defaults to the Asia/Kolkata business date. For prefix searches use lower(name), lower(student_id) or normalized mobile with an escaped prefix followed by %. Filter by institute even with RLS. For a stable active roster use the last UUID as a cursor, omitting its predicate on page one.

```sql
select id, student_id, name, batch_id
from public.students
where institute_id = $1 and active and id > $2
order by id limit 50;
```

## Classes and batches (00500)

- Use the public create, update and set-status functions for each of session, class and batch. Direct hierarchy mutations are denied. Bind every edit argument, including explicit nulls to clear optional defaults. A class can have zero or one active default batch. Check for conflicts when restoring. An archived ancestor closes admissions without rewriting descendant statuses. Explicitly archived children stay archived on parent restore.
- New active enrollments, transfers and reactivations require an open destination. Dated sessions include both endpoints in Asia/Kolkata. Ongoing sessions have no bounds. Ending a term never deactivates students. Admission dates may predate the current session but cannot be newly set in the future.
- Existing student column grants still support imported codes. Each student has one current batch. The audit trail is not an enrollment ledger. Before wiring the preview to real transfers, provide atomic history and restrict direct writes accordingly. Never recompute historical charges from editable defaults.
- At the default READ COMMITTED isolation level, hierarchy and enrollment writes lock the subscription, then recheck authority and term validity. Inserts take that lock before numbering. UPDATE already holds a student row before row triggers run. Keep hierarchy operations free of roster row locks. Use one tenant and deterministic row order per transaction. Retry the whole transaction on serialization failure or deadlock.
- Before release reconcile the ledger with the earlier 20261224000400 settings migration (PR #10). Run the [read-only preflight](../supabase/verification/preflight_05b1.sql) before 00500, review closed terms, resolve invalid names, duplicate groups and nonfinite dates with the owner, and inspect actual grants and function owners. Verify a restorable backup, rehearse on staging and apply the migration transactionally only with approval. Each session with batches gets one General class. Only a sole legacy batch becomes default. Compare keys, counts and counters after upgrade. Allow a maintenance window for table locks and index creation.

## Student management and enrollment lifecycle (00600)

- Migration `20261228000600_student_lifecycle.sql` sits after PR #10 (`20261224000400`) and PR #13 (`20261226000500`). Run the [read-only preflight](../supabase/verification/preflight_04b1.sql) before applying.
- Adds optional student profile fields (no student photo column or storage bucket), optimistic locking `version`, and append-only `public.student_enrollment_events` with honest `baseline` events (`effective_date = null`, `actor_id = null`) for pre-existing rows.
- See the [student RPC contract](student-rpc.md) for exact arguments, retries, role-specific projections, versions and clear semantics. Direct authenticated `INSERT` / `UPDATE` on `public.students` are revoked atomically. Use these RPCs:
  - **Write (`SECURITY DEFINER`, tenant-scoped idempotency key + SHA-256 payload fingerprint):** `admit_student` (Admin/Accountant; explicit `p_student_id` Admin-only), `update_student_profile` (Admin, requires `p_expected_version`), `transfer_student_batch` (Admin; succeeds at full plan capacity when destination batch has space), `deactivate_student` (Admin; requires reason), `reactivate_student` (Admin; requires open destination batch and rechecks plan + batch capacity).
  - **Read (`SECURITY INVOKER`, RLS preserved):** `check_student_duplicates`, `search_students` (keyset pagination capped at 50), `student_counts`, `get_student_profile` (latest 50 events for admins only).
- Probable duplicates (same normalized name + phone across active/inactive) require `p_confirm_duplicate = true`; legitimate siblings sharing a guardian mobile are always allowed.

## Financial database & fee generation engine (00700)

- Migration `20261229000700_fee_generation_foundation.sql` sits after `000600` (leaving `20261224000400` reserved for pending PR #10). Run the [read-only preflight](../supabase/verification/preflight_06b1.sql) before applying.
- Stores all monetary values strictly as integer paise with deterministic half-up rounding, tenant-safe composite foreign keys, RLS, append-only waivers/policies/audit logs, and private SHA-256 payload idempotency.
- Supports manual (default) and configurable automatic monthly tuition generation (no hosted scheduler activated), approved priority (`student → batch → class`), explicit zero vs missing fee configuration, mid-month transfer history lookup, pro-rata/leap-year/free-last-N-days rules, concessions, waivers, and versioned late-fee policy snapshots.
- Approved subscription limits remain Free **49**, Starter **250**, Growth **750**. See [docs/fee-rpc.md](fee-rpc.md) for exact RPC signatures, permission matrix, and the Phase 06B.2 payment/receipt contract (`RCP-YYYY-YY-00001`). Use these RPCs:
  - **Write (`SECURITY DEFINER`, tenant-scoped idempotency key + SHA-256 payload fingerprint):** `admit_student` (Admin/Accountant; explicit `p_student_id` Admin-only), `update_student_profile` (Admin, requires `p_expected_version`), `transfer_student_batch` (Admin; succeeds at full plan capacity when destination batch has space), `deactivate_student` (Admin; requires reason), `reactivate_student` (Admin; requires open destination batch and rechecks plan + batch capacity).
  - **Read (`SECURITY INVOKER`, RLS preserved):** `check_student_duplicates`, `search_students` (keyset pagination capped at 50), `student_counts`, `get_student_profile` (latest 50 events for admins only).
- Probable duplicates (same normalized name + phone across active/inactive) require `p_confirm_duplicate = true`; legitimate siblings sharing a guardian mobile are always allowed.

## Development and migration

Apply approved migrations in timestamp order. The second migration adds a private counter table, a composite student key, subscription terms and write policies. Counters initialize lazily and check existing codes. Existing Free rows receive the migration time as their start. If an intermediate database has paid rows, the migration stops before assigning any guessed terms. Prepare a reviewed backfill from verified billing records for that environment before proceeding. Never remove those rows to make the migration pass.

Use PostgreSQL 17 server and client tools as an unprivileged OS user. From the repository root run

```sh
export PATH="$(pg_config --bindir):$PATH"
bash supabase/tests/run.sh
```

The script creates a new socket-only cluster in a private temporary directory, applies migrations in order, runs role and concurrent tests, and discards only that cluster. The bootstrap emulates Auth IDs and JWT subjects. Never run the test SQL against a linked database. Use a new timestamped migration for each change. Never edit an applied migration. Review generated SQL for grants, RLS and data preservation.

## Connect a hosted project later

No connection is required now. After approval, use a separate empty Supabase staging project first.

1. In Supabase create the project, record its region and PostgreSQL version, and save the database password in a password manager. Copy the project reference from Project Settings → General.
2. On a trusted workstation with Node 24, Docker and the repository checked out, run the following commands from the repository root. Replace PROJECT_REF with the verified reference. Authenticate in the browser and enter the database password only at the CLI prompt.

```sh
npx supabase@2 login
npx supabase@2 projects list
npx supabase@2 link --project-ref PROJECT_REF
npx supabase@2 migration list --linked
npx supabase@2 db push --linked --dry-run
```

3. Stop for unexpected migrations, schema conflicts or an existing project with data. Verify the target, backup and pending SQL. Only after separate migration approval run `npx supabase@2 db push --linked`, then `npx supabase@2 migration list --linked`.
4. Verify RLS and grants in staging, test two fictional institutes using real Auth tokens and confirm the private schema is unexposed. Repeat the review for production separately. No Cloudflare variables, website changes or service keys are required. Never run a linked reset.

## Backup and recovery

Before real use, schedule daily encrypted off-site backups and a fresh snapshot before each migration. Check the project's actual managed backup retention and download options. Do not assume free-tier recovery. Target at most one day of lost changes with daily snapshots. Keep seven daily and four weekly copies with restricted access and test a restore quarterly.

For an application-only export, use an encrypted folder outside the repository with private permissions. Set SAFE_DIR to that absolute folder and run from the verified linked checkout.

```sh
umask 077
: "${SAFE_DIR:?Choose a secure backup directory}"
snapshot="$(mktemp -d "$SAFE_DIR/myfeedesk.XXXXXXXX")"
npx supabase@2 db dump --linked --data-only --schema public --file "$snapshot/data.sql"
git rev-parse HEAD > "$snapshot/revision"
npx supabase@2 migration list --linked > "$snapshot/migrations"
```

Record the deployed migration commit and table counts alongside the export. Private student counters and request history are outside this public dump. Restore both from a protected backup to preserve numbering and prevent duplicate retries. On a fresh restore the allocator skips all restored codes, including inactive ones. A public data dump excludes managed Auth users and other service state. Arrange a supported complete recovery path for Auth identities before onboarding users. Prefer a provider snapshot restored into an isolated project. If using logical recovery, restore matching Auth UUIDs first, apply the recorded schema migrations on a fresh target and import with a trusted database operator. Reconcile the seeded plan catalog and temporarily suppress application triggers during the isolated import to avoid duplicate history. Verify sequences, foreign keys, tenant counts, active limits, audit history and authenticated isolation before allowing traffic. Never overwrite the source during recovery. Use a forward corrective migration for schema mistakes. Keep the old project intact until recovery is verified and cutover is approved.

## Hosted access checks

Use the [Phase 02C staging procedure](../supabase/verification/README.md) after separate approval. The existing local database tests remain responsible for concurrency and expiry regression coverage.

See [account settings](account-settings.md) for profile backfill, private Storage, logo audit and aggregate subscription access.
