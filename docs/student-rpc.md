# Student integration contract · 00600 (merged PR #15)

Use Supabase JS with the signed-in user's session and named arguments. No direct roster mutations. Never ship privileged keys. Keep UUIDs separate from display codes. Read the current authorized institute, clear all tenant caches on session changes and always let PostgreSQL decide permissions and remaining seats.

## Reads and capacity

- Both active roles can search and check duplicates. Suspended or foreign memberships yield no rows or a null profile. Lapsed terms preserve reads. Missing fields in limited responses are unknown, never editable blanks.
- Use `search_students` for the list. Use `p_active=true` for active, false for inactive and null for both. Class and batch filters intersect. Search matches literal case-insensitive prefixes of name, code, guardian, admission or roll number. Phone-only queries need at least three digits. Use national digits for partial phone searches. Complete +91 and trunk-prefixed numbers are normalized. There is no session filter or alternate-phone search.
- Order is UUID ascending. Pass the last returned `id` as `p_after_id`, reset the cursor on filter or tenant changes and after writes. Page size defaults to 25, clamped to 1–50. A short page ends the list. This is not a snapshot across requests.
- `student_counts(tenant)` returns one row of active and inactive counts and current plan limit. With a batch UUID the counts are batch-only and the plan limit remains institute-wide. Null batch capacity means uncapped. No row means unavailable. Use both scopes for admission and reactivation. Transfers consume only a destination seat. Never infer usage from page length or hardcode a plan. PR #10's `plan_usage` can supply the overall active count when already loaded.
- `get_student_profile` returns `{student,batch,class,session,events}`. Accountants receive ID, institute, code, name, guardian, mobile, batch, admission date, active flag and version with an empty history. Admins also see optional fields, deactivation details, timestamps and up to 50 events ordered by effective date descending (null last), then event ID descending. Older events are available to admins via the RLS-protected event table. Baseline means legacy state with unknown start date and actor. Show no invented dates. Preserve original admission events when a date is later corrected.
- Direct student SELECT is restricted to directory columns. Request named columns only. Never log contacts, reason notes, payloads or raw database errors. Enrollment notes are confidential admin data. Keep personal details out of free text and request keys.

## Writes

- Both roles can admit. Only admins may provide an imported `p_student_id` (text, 100 characters maximum). Omit for automatic numbering. All other student ID arguments are internal UUIDs. No photo input. One batch per active student. Keep inactive records and their permanent codes.
- For each admission run `check_student_duplicates` with the name and full mobile. It returns at most ten matches, probable duplicates first. Shared numbers alone allow siblings. Confirm the same normalized name and phone explicitly, including inactive matches. PostgreSQL rechecks inside the transaction. A confirmed submission uses a new key.
- Send dates as YYYY-MM-DD in Asia/Kolkata. Admission defaults to today. DOB cannot follow admission. Transitions must be finite, no later than today and no earlier than admission or previous transitions. Destination session, class and batch must be active and the session open today. Deactivation needs a reason code (2–80 characters). Optional event notes have a 240-character limit.
- Validate Indian mobile numbers as ten digits starting 6–9, with optional +91 or trunk 0. Alternate must differ. Keep existing legacy primary numbers unchanged when not editing them. Use the existing form's limits and enum values in `src/lib/student-types.ts`. If WhatsApp differs, require a number. Omit both WhatsApp inputs on edits to preserve them. Send `p_whatsapp_same=true` to remove the separate number. A new separate number implies false unless true is explicitly provided.
- All edits, transfers, deactivations and reactivations are admin-only and **require the last read version**. SQL defaults of null on trailing versions exist for named-call compatibility and fail with 40001. The database increments version once per committed change.
- Profile edits require the four core fields (name, guardian name, mobile, admission date). Optional nulls, blanks and omissions preserve data. To remove values send `p_clear_fields` with only the following column names. Clear wins over a supplied value. Unknown keys are rejected.

```text
guardian_relation father_name mother_name alternate_mobile admission_number
roll_number date_of_birth gender previous_school address remarks
```

```ts
const { data, error } = await supabase.rpc("update_student_profile", {
  p_institute_id: instituteId,
  p_request_key: intent.key,
  p_student_id: row.id,
  p_expected_version: row.version,
  p_name: row.name,
  p_guardian_name: row.guardian_name,
  p_mobile: row.mobile,
  p_admitted_on: row.admitted_on,
  p_roll_number: "12",
  p_clear_fields: ["previous_school"],
});
```

## Retry and error handling

Generate one random UUID per intent (8–128 non-whitespace characters). Disable double submission. On a timeout retry the identical named payload including original version and key as the same user. Never automatically replace a key after an ambiguous result. An omitted admission date stays omitted on retry, including after midnight. The result is `{student,event_id,replayed}`. A replay returns the same event ID and currently authorized student state, which may have a later version. Refresh roster, profile and capacity after success. The private deduplication table retains keys, actor, operation, tenant, digest, references and timestamp for the lifetime of the history. Do not prune independently or old retries could be treated as new admissions. Include it in restricted backups.

| SQLSTATE              | UI action                                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 42501                 | Stop, refresh session, membership and term. Never reveal another tenant.                                                     |
| P0002                 | Record unavailable. Refresh directory.                                                                                       |
| P0001                 | For probable admission duplicates request confirmation. Do not auto-confirm.                                                 |
| 40001                 | Reload student and compare changes before resubmitting a stale edit. Retry genuine serialization failures with the same key. |
| 55P03 / 40P01         | Busy membership or lock conflict. Bounded backoff with the same key and payload.                                             |
| 22023                 | Invalid argument or conflicting key. Correct input or reconcile the previous result.                                         |
| 23505                 | Code conflict. Check existing records. Never overwrite.                                                                      |
| 23514 / 23503 / 23502 | Validate fields, dates, state, tenant-scoped destination and current capacity. Refresh before another attempt.               |

## Exact PostgREST arguments and result types

Parameters without defaults are required. Use explicit named arguments even when optional fields are skipped.

```sql
admit_student(
  p_institute_id uuid,
  p_request_key text,
  p_batch_id uuid,
  p_name text,
  p_guardian_name text,
  p_mobile text,
  p_admitted_on date default null,
  p_student_id text default null,
  p_guardian_relation text default null,
  p_father_name text default null,
  p_mother_name text default null,
  p_alternate_mobile text default null,
  p_whatsapp_same boolean default true,
  p_whatsapp_mobile text default null,
  p_admission_number text default null,
  p_roll_number text default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_previous_school text default null,
  p_address text default null,
  p_remarks text default null,
  p_confirm_duplicate boolean default false
) returns jsonb

update_student_profile(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_expected_version bigint,
  p_name text,
  p_guardian_name text,
  p_mobile text,
  p_admitted_on date,
  p_guardian_relation text default null,
  p_father_name text default null,
  p_mother_name text default null,
  p_alternate_mobile text default null,
  p_whatsapp_same boolean default null,
  p_whatsapp_mobile text default null,
  p_admission_number text default null,
  p_roll_number text default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_previous_school text default null,
  p_address text default null,
  p_remarks text default null,
  p_reason_note text default null,
  p_clear_fields text[] default array[]::text[]
) returns jsonb

transfer_student_batch(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_target_batch_id uuid,
  p_effective_date date,
  p_reason text default null,
  p_expected_version bigint default null
) returns jsonb

deactivate_student(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_effective_date date,
  p_reason_code text,
  p_reason_note text default null,
  p_expected_version bigint default null
) returns jsonb

reactivate_student(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_target_batch_id uuid,
  p_effective_date date,
  p_reason_note text default null,
  p_expected_version bigint default null
) returns jsonb

check_student_duplicates(
  p_institute_id uuid,
  p_name text,
  p_mobile text
) returns table (
  id uuid,
  student_id text,
  name text,
  guardian_name text,
  mobile text,
  batch_id uuid,
  active boolean,
  match_kind text
)

search_students(
  p_institute_id uuid,
  p_active boolean default null,
  p_class_id uuid default null,
  p_batch_id uuid default null,
  p_query text default null,
  p_after_id uuid default null,
  p_limit integer default 25
) returns table (
  id uuid,
  student_id text,
  name text,
  guardian_name text,
  mobile text,
  batch_id uuid,
  class_id uuid,
  session_id uuid,
  batch_name text,
  class_name text,
  admission_number text,
  roll_number text,
  admitted_on date,
  active boolean,
  deactivated_on date,
  version bigint
)

student_counts(p_institute_id uuid, p_batch_id uuid default null) returns table (active_count bigint, inactive_count bigint, student_limit integer, batch_capacity integer)

get_student_profile(
  p_institute_id uuid,
  p_student_id uuid
) returns jsonb
```

## Release boundary

Rehearse 00100 → 00200 → 00300 → 00400 (PR #10) → 00500 → 00600. PR #15 also tests without 00400. When combining the branches, keep the 00600 RPC fixtures in `tests/access.sql` and insert `\ir settings.sql` immediately after the accountant STU-0003 assertion while the Starter fixture has two active students and one active accountant. Keep PR #10's Storage bootstrap. Run the entire disposable database suite on both server majors.

Before hosted approval reconcile migration history, finish old fixture cleanup, check backup and restore including private counters and request history, run the read-only preflight after 00500, inspect actual owners and effective grants, and plan for DDL locks. Use one transaction. Compare UUIDs, codes, active counts, counters and baseline events. Confirm the private schema is unexposed. Rehearse real Auth and PostgREST on a separately approved disposable project. Do not use the old 00500 direct-write verification or bypass append-only guards.
