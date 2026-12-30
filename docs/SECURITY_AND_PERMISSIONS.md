# MyFeeDesk — Security, Tenant Isolation & Permissions

> **Scope:** Documents implemented and pending security controls verified in `main` (`8796458`) and open PRs #10, #19, and #20. Contains zero credentials or personal data.

---

## 1. Multi-Tenant Isolation Model

- **Every tenant-owned record carries `institute_id`.** Cross-institute foreign keys are blocked using composite unique keys (e.g., `(institute_id, id)` on `students`, `(institute_id, session_id, class_id)` on `batches`, `batches_hierarchy_key` on `fee_charges`).
- **PostgreSQL Row Level Security (RLS)** is enabled on all public tables. Anonymous (`anon`) users have **zero** access to tenant data.
- **Unexposed private schema:** `fee_private` must **never** be added to Supabase Data API exposed schemas. It houses authorization helpers (`member`, `current_term`, `lock_tenant_write`), rounding/FY helpers, independent counters (`student_numbers`, `receipt_numbers`, `refund_numbers`), and SHA-256 idempotency tables.
- **Live membership check:** Never trust client-provided role claims or cached tenant identity. `fee_private.member(institute_id, admin_only)` validates `auth.uid()` against the live `institute_memberships` row. Suspending a membership revokes access on subsequent requests.
- **`SECURITY DEFINER` safety:** Mutating RPCs set `search_path = ''`, explicitly revoke `PUBLIC`/`anon` execution, lock the subscription row first (`lock_tenant_write` / `lock_student_write` with membership `FOR SHARE NOWAIT` in PR #19 `96db9ef`), and revalidate active membership, role, and subscription term dates (`expires_at <= clock_timestamp()`) **after** acquiring locks.
- **Two-institute isolation tests:** Every database suite (`access.sql`, `classes.sql`, `defense.sql`, `students.sql`, `fees.sql`, `payments.sql`, `reports.sql`) tests cross-tenant isolation between independent institutes, plus concurrency tests verify independent institutes do not block each other.

---

## 2. Role & Permission Matrix

| Capability                                                                                       |      Institute Admin (active term)       |    Accountant (active term)     | Expired Term (Admin / Accountant) |       Suspended / Foreign / Anon       |
| ------------------------------------------------------------------------------------------------ | :--------------------------------------: | :-----------------------------: | :-------------------------------: | :------------------------------------: |
| Read own `profiles`, `subscription_plans`                                                        |                  Allow                   |              Allow              |               Allow               | Self-profile only (active Auth) / Deny |
| Read own institute & active membership roster                                                    |           Allow (full roster)            |     Allow (own membership)      |         Allow (read-only)         |        Deny (`42501` / 0 rows)         |
| Manage sessions, classes & batches (`000500`)                                                    |               Allow (RPC)                |            Read only            |             Read only             |                  Deny                  |
| Search students, counts, duplicate check (`000600`)                                              |                  Allow                   |              Allow              |         Allow (read-only)         |                  Deny                  |
| Admit student (auto Student ID)                                                                  |                  Allow                   |              Allow              |          Deny (`42501`)           |                  Deny                  |
| Admit student with imported `p_student_id`                                                       |                  Allow                   |         Deny (`42501`)          |               Deny                |                  Deny                  |
| Edit profile, transfer, deactivate, reactivate student                                           |          Allow (versioned RPC)           |         Deny (`42501`)          |               Deny                |                  Deny                  |
| Read student enrollment history & optional profile fields                                        | Allow (latest 50 via RPC; older via RLS) |    Deny (limited projection)    |          Admin read-only          |                  Deny                  |
| Direct `INSERT` / `UPDATE` / `DELETE` on `students`, hierarchy, financial tables                 |                 **Deny**                 |            **Deny**             |             **Deny**              |                **Deny**                |
| Read fee config, rules, late policies, student charges (`000700`)                                |                  Allow                   |              Allow              |         Allow (read-only)         |                  Deny                  |
| Read concessions, waivers, generation runs, financial audits (`000700`)                          |                  Allow                   |              Deny               |          Admin read-only          |                  Deny                  |
| Manage fee rules, settings, concessions, waivers, one-time charges, manual generation (`000700`) |               Allow (RPC)                |         Deny (`42501`)          |               Deny                |                  Deny                  |
| Trigger `execute_monthly_fee_generation` with `p_mode = 'automatic'`                             |            **Deny (`42501`)**            |            **Deny**             |             **Deny**              |                **Deny**                |
| Collect payment & reprint receipt (`000800`, PR #19)                                             |                  Allow                   |              Allow              |      Deny write / Allow read      |                  Deny                  |
| Submit payment correction request (`000800`, PR #19)                                             |                  Allow                   |              Allow              |               Deny                |                  Deny                  |
| Reverse payment, resolve correction, approve refund (`000800`, PR #19)                           |                  Allow                   |         Deny (`42501`)          |               Deny                |                  Deny                  |
| Read dashboard, pending directory, reports, statements (`000900`, PR #20)                        |         Allow (unredacted notes)         | Allow (internal notes redacted) |         Allow (read-only)         |                  Deny                  |
| Edit personal profile (`000400`, PR #10)                                                         |               Allow (self)               |          Allow (self)           |           Allow (self)            |                  Deny                  |
| Edit institute settings & branding logo (`000400`, PR #10)                                       |           Allow (active term)            |            Read only            |             Read only             |                  Deny                  |

### `service_role` Boundaries

- **Never expose `service_role` or secret keys in the frontend, static build, browser, or human platform-owner account.**
- `next.config.ts` fails the build if `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` does not match `sb_publishable_*` or `NEXT_PUBLIC_SUPABASE_URL` does not match `https://<20-char-ref>.supabase.co`.
- `service_role` can provision institutes/subscriptions/memberships and adjust plans/terms, but has **no direct grants** on `students`, `academic_sessions`, `classes`, `batches`, or `audit_logs`.
- `fee_private.execute_automatic_fee_generation` is strictly revoked from `public`, `anon`, `authenticated`, and `service_role` until a future scheduler is explicitly approved.

---

## 3. Authentication & Session Security

- **PKCE flow (`@supabase/supabase-js`):** `src/lib/supabase.ts` uses `flowType: "pkce"`, `persistSession: true`, `autoRefreshToken: true`, and `detectSessionInUrl: false`.
- **Static shell safety:** `/app/index.html` contains zero tenant data (`scripts/verify-export.mjs` enforces this). Tokens live in browser origin storage accessible to same-origin JavaScript — keep all third-party scripts off account pages.
- **Registration (`000300`, `/register/`):** Gated by `NEXT_PUBLIC_REGISTRATION_ENABLED=false` in production and Auth signup toggle in Supabase. Signup metadata holds descriptive fields only; trigger snapshots verified Auth email/UUID on confirmation. PKCE callback strips URL query/fragment and accepts no external redirect target.
- **Password recovery (`000400`, PR #10 — awaiting staging gate):** Uses standard Supabase Reset Password email (`{{ .ConfirmationURL }}`) with same-browser S256 PKCE verifier stored temporarily and deleted before exchange. Global sign-out revokes refresh tokens (note: existing JWT access tokens remain valid until their short expiry).
- **Institute Logo Edge Function (PR #10 — awaiting staging gate):**
  - Disables legacy gateway JWT check in `config.toml`; forwards caller's Bearer JWT to PostgREST (`logo_admin_id`). Missing/invalid/inactive/non-admin callers fail closed before any server credential is used.
  - Accepts only bounded, verified RGB/RGBA PNGs (strips ancillary metadata, checks checksums/dimensions/inflated size/filters).
  - Canonical private path `<institute_id>/logo.png`; no public URLs; short cache lifetimes.
  - **Known operational limitation:** Storage mutation and audit write are separate HTTP operations; if audit fails after Storage succeeds, the function reports failure so operators reload and reconcile.

---

## 4. Privacy, Logging & Data Exposure Rules

- **Non-PII operational audits:** `audit_logs` and `financial_audit_logs` record entity, key, timestamp, operation, actor, and state transitions — **never** student names, phone numbers, internal medical/hardship reasons, or raw payloads.
- **Internal notes redaction:**
  - Student enrollment notes: Admin only (`get_student_profile` returns empty events to Accountants).
  - Waiver reasons, refund reasons, payment internal notes, reversal reasons: redacted for Accountants in `000700`–`000900` read RPCs and excluded from all parent-facing payloads.
  - Direct member `SELECT` restrictions _(PR #19 `96db9ef`)_: `public.payments` grants only safe columns (excluding `note` and `reversal_reason`); `payment_refunds`, `payment_refund_items`, and `payment_correction_requests` allow direct `SELECT` for **Admins only**. Accountants receive redacted statements and may submit correction requests via RPC.
  - Actor-bound idempotency _(PR #19 `96db9ef`)_: Replaying another actor's request key is denied (`42501`).
  - Cross-tenant credit origin prevention _(PR #19 `96db9ef`)_: `student_credit_ledger.origin_credit_entry_id` uses composite FK `(institute_id, student_id, origin_credit_entry_id)`.
- **WhatsApp payloads:** `get_receipt_share_payload`, `get_pending_reminder_payload`, and `get_pending_reminders_batch` exclude internal notes, exclude upcoming dues from pending totals, return no public receipt URLs, require explicit human review (`requires_review: true`), and carry the disclaimer `"Opening WhatsApp does not confirm delivery."`
- **No PII in URLs or telemetry:** Never pass student names, phone numbers, or free-text notes to URL parameters on authenticated routes or to logging/telemetry services.
- **No permanent binary uploads for students or receipts:** Zero student photo storage, zero base64 PDF blobs, zero `bytea` receipt files in PostgreSQL or Storage.
- **Bounded queries:** Directory reads enforce keyset pagination (`limit <= 50` for students/pending fees, `<= 100` for payment history) — no unrestricted full-roster downloads.

---

## 5. Idempotency & Input Defense

- Every mutating RPC requires a caller-generated `p_request_key` (8–128 non-whitespace chars) scoped by tenant + actor + operation + SHA-256 payload digest in `fee_private.idempotency_requests` / `fee_private.financial_idempotency_requests`.
- Reusing a key with a different payload or operation fails with `22023`.
- Reusing an identical key/payload returns the committed result with `"replayed": true` without creating duplicate students, charges, receipts, or refunds.
- `search_students` and `get_pending_fees_directory` escape SQL `LIKE` wildcards (`%`, `_`, `\`) and enforce minimum digit length for partial phone searches.
- CSV exports in the dev prototype guard against spreadsheet formula injection (`=`, `+`, `-`, `@`). Carry this rule into future production CSV exports.

---

## 6. Approved Subscription Capacities

| Plan    | Active Students | Admins | Accountants |
| ------- | --------------: | -----: | ----------: |
| Free    |              49 |      1 |           0 |
| Starter |             250 |      1 |           1 |
| Growth  |             750 |      1 |           3 |

Violating active limits aborts atomically with SQLSTATE `23514`. Transfers between batches keep active student count unchanged, so transfers remain allowed at full plan capacity when the destination batch has space.
