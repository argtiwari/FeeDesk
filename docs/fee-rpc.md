# MyFeeDesk Financial Database & Fee Generation Contract · Phase 06B.1 (`000700`)

Migration: `supabase/migrations/20261229000700_fee_generation_foundation.sql`

> **Scope note:** Phase 06B.1 implements the financial schema, effective-dated fee rules, monthly tuition generation engine, concessions, waivers, late fee policy snapshots, idempotency, and audit history. **Actual payment recording, receipt issuance, refunds, and cron schedulers are NOT implemented yet** (Phase 06B.2).

## Approved Subscription Limits (Unchanged)

| Plan    | Active students | Admins | Accountants | Monthly (paise) | Yearly (paise) |
| ------- | --------------: | -----: | ----------: | --------------: | -------------: |
| Free    |              49 |      1 |           0 |               0 |              0 |
| Starter |             250 |      1 |           1 |           49900 |         499900 |
| Growth  |             750 |      1 |           3 |           99900 |         999900 |

The earlier proposed Starter reduction to 199 is **cancelled**. Existing `src/lib/pricing.ts`, `docs/database.md`, and `20261224000100_foundation.sql` all match **250**.

## Core Business Rules & Invariants

1. **Integer paise only:** Every monetary column uses `bigint`/`integer` paise (`>= 0`). Rounding uses deterministic **half-up** integer division (`fee_private.round_half_up_div`). Zero floating-point arithmetic.
2. **Fee priority:** `student` agreement rule → `batch` override rule → `batches.monthly_fee_paise` default (tuition only) → `class` rule → `classes.monthly_fee_paise` default (tuition only).
3. **Explicit zero vs missing config:** An explicit rule or default of `0` creates a `0`-paise charge (`fee_source = 'explicit_zero'`). Absent rules and `NULL` defaults report `missing_config` (`missing_fee_configuration`) — never silently treated as `0`.
4. **Mid-month batch transfers:** Resolved via `fee_private.effective_batch_for_period` using append-only `student_enrollment_events` — if a student transfers on 15 Jan (`₹1,000 → ₹1,500`), **January keeps `₹1,000`** (even if generated after 15 Jan) and **February uses `₹1,500`**. Missing historical events never fabricate movement dates.
5. **Joining & calendar rules (`Asia/Kolkata`):** Calendar month or admission-anniversary cycle; `full`, `pro_rata` (half-up), or `next_month` first-month billing; configurable free last `N` days (`0..28`). Clamped day-of-month handles Feb 28, leap year Feb 29, 30-day months, and April 1 financial-year transitions. Never bills before `admitted_on`, never generates future charges for inactive students, skips full-period deactivation gaps (`inactive_during_period`) even if generated after reactivation, and uses the reactivated batch for mid-month reactivations.
6. **Immutability & duplicate prevention:**
   - `fee_charges` original amounts, hierarchy IDs, rule provenance, billing snapshot, and late-fee policy snapshot are strictly immutable; `DELETE` is forbidden.
   - Partial unique indexes prevent duplicate `(institute_id, student_id, category_code, period_month)` monthly tuition charges and duplicate `(institute_id, student_id, category_code)` registration charges across overlapping or concurrent runs.
   - `discount_paise + waiver_paise <= original_paise` (never negative).
   - `paid_principal_paise <= original_paise - discount_paise - waiver_paise` (already-paid amounts can never be waived).
7. **Concessions & sibling suggestions:** Fixed, percent (basis points `1..10000`), and full scholarship; overlap check rejects intersecting active concessions on the same student/category. Sibling mobile matches require explicit Admin approval (`status = 'pending_approval'` when `p_approve = false`).
8. **Waivers & privacy:** Admin-only append-only `fee_waivers` and `late_fee_waivers` with mandatory reason codes/notes. Internal medical/financial hardship notes stay strictly Admin-only (RLS + excluded from `financial_audit_logs` and parent projections). Fully waived tuition yields `0` late fees.
9. **Late fees (default OFF):** Versioned append-only `late_fee_policies`. Each charge stores its applicable `late_fee_policy_id` and `late_fee_policy_snapshot` so later policy edits never rewrite historical liabilities. Linear non-compounding fixed or daily formula with grace days, optional cap, and `apply_on_partial_balance` flag. Assessed late fees freeze on first payment or late-fee waiver.

## Exact RPC Signatures (`public.*`)

All mutating RPCs are `SECURITY DEFINER`, `set search_path = ''`, lock `fee_private.lock_tenant_write(p_institute_id, true)` first, check actor-scoped SHA-256 payload idempotency in `fee_private.financial_idempotency_requests`, and append non-PII events to `public.financial_audit_logs`.

| RPC                                                                                                                                                                                                                                            | Who                     | Purpose                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upsert_fee_category(p_institute_id, p_request_key, p_code, p_name, p_frequency, p_status default 'active')`                                                                                                                                   | Admin                   | Create/update/archive built-in or custom fee category                                                                                                                                                                                                            |
| `upsert_billing_settings(p_institute_id, p_request_key, p_expected_version, p_generation_mode, p_billing_cycle, p_first_month_mode, p_free_last_n_days, p_due_day, p_advance_discount_min_months default 0, p_advance_discount_bps default 0)` | Admin                   | Versioned billing settings (`40001` on stale version); `manual` default, `automatic` supported                                                                                                                                                                   |
| `set_late_fee_policy(p_institute_id, p_request_key, p_enabled, p_due_day, p_grace_days, p_mode, p_amount_paise, p_max_cap_paise, p_apply_on_partial_balance, p_effective_from)`                                                                | Admin                   | Append new immutable late-fee policy version                                                                                                                                                                                                                     |
| `upsert_fee_rule(p_institute_id, p_request_key, p_category_code, p_scope, p_target_id, p_amount_paise, p_effective_from, p_note default null, p_retire_rule_id default null, p_expected_version default null)`                                 | Admin                   | Add effective-dated class/batch/student rule or prospectively retire one                                                                                                                                                                                         |
| `create_student_concession(p_institute_id, p_request_key, p_student_id, p_category_code, p_kind, p_value, p_label, p_reason, p_effective_from, p_expires_on default null, p_source default 'manual', p_approve default true)`                  | Admin                   | Create concession/scholarship (overlap-checked)                                                                                                                                                                                                                  |
| `set_student_concession_status(p_institute_id, p_request_key, p_concession_id, p_expected_version, p_status)`                                                                                                                                  | Admin                   | Approve/reject/expire concession (`40001` on stale version)                                                                                                                                                                                                      |
| `create_one_time_charge(p_institute_id, p_request_key, p_student_id, p_category_code, p_charge_kind, p_period_month, p_description, p_amount_paise, p_due_date default null)`                                                                  | Admin                   | Issue `registration` (unique per student+category) or `one_time` charge                                                                                                                                                                                          |
| `preview_monthly_fee_generation(p_institute_id, p_period_month, p_scope_type default 'institute', p_scope_id default null, p_after_student_id default null, p_limit default 50)`                                                               | Admin                   | Set-based paginated preview + exact aggregate totals + `preview_hash`                                                                                                                                                                                            |
| `execute_monthly_fee_generation(p_institute_id, p_request_key, p_period_month, p_scope_type, p_scope_id, p_expected_preview_hash, p_mode default 'manual', p_confirm default false)`                                                           | Admin (manual only)     | Revalidates `preview_hash` (incl. `institute_billing_settings`) inside lock (`40001` if stale); rejects `NULL`/invalid `p_mode` (`22023`), rejects `p_mode = 'automatic'` (`42501`), requires `p_confirm = true`; set-based insert with `ON CONFLICT DO NOTHING` |
| `fee_private.execute_automatic_fee_generation(p_institute_id, p_request_key, p_period_month, p_scope_type default 'institute', p_scope_id default null, p_expected_preview_hash default null)`                                                 | Internal only (revoked) | Strictly revoked from `public`, `anon`, `authenticated`, and `service_role`. Locks term (`FOR UPDATE`) and `institute_billing_settings` (`FOR SHARE`); rejects when settings are missing or `generation_mode <> 'automatic'` (`23514`). No scheduler is active.  |
| `grant_fee_waiver(p_institute_id, p_request_key, p_charge_id, p_kind, p_amount_paise, p_reason_code, p_internal_reason_note, p_parent_label default 'Approved waiver')`                                                                        | Admin                   | Append-only principal waiver capped at unpaid balance                                                                                                                                                                                                            |
| `grant_late_fee_waiver(p_institute_id, p_request_key, p_charge_id, p_amount_paise, p_internal_reason_note, p_parent_label default 'Late fee waiver')`                                                                                          | Admin                   | Freezes `assessed_late_paise` from snapshot and records waiver                                                                                                                                                                                                   |
| `get_fee_configuration(p_institute_id)`                                                                                                                                                                                                        | Admin / Accountant      | Categories, settings, latest late-fee policy, active rules (reads preserved on expiry)                                                                                                                                                                           |
| `get_fee_charge_late_preview(p_institute_id, p_charge_id, p_as_of_date default null)`                                                                                                                                                          | Admin / Accountant      | Read-only frozen or computed late-fee breakdown for Phase 06B.2                                                                                                                                                                                                  |
| `get_student_fee_charges(p_institute_id, p_student_id, p_as_of_date default null)`                                                                                                                                                             | Admin / Accountant      | Student charges with principal, late fee, and balance breakdown (no internal notes)                                                                                                                                                                              |

## Permission Matrix

| Resource / Action                                                                                            | Admin (active term) | Accountant (active term) | Expired term (Admin/Acct) | Suspended / Foreign / Anon |
| ------------------------------------------------------------------------------------------------------------ | ------------------- | ------------------------ | ------------------------- | -------------------------- |
| Read `fee_categories`, `billing_settings`, `late_fee_policies`, `fee_rules`, `fee_charges`                   | Allow               | Allow                    | Allow (read-only)         | Deny                       |
| Read `student_concessions`, `fee_generation_runs`, `fee_waivers`, `late_fee_waivers`, `financial_audit_logs` | Allow               | Deny                     | Admin only                | Deny                       |
| All mutating RPCs & `preview_monthly_fee_generation`                                                         | Allow               | Deny (`42501`)           | Deny (`42501`)            | Deny (`42501`)             |
| Direct `INSERT` / `UPDATE` / `DELETE` on any financial table                                                 | Deny (`42501`)      | Deny (`42501`)           | Deny (`42501`)            | Deny (`42501`)             |

## Error Handling

| SQLSTATE | Meaning & Client Action                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------- |
| `42501`  | Unauthorized, suspended, expired subscription, or direct write blocked — refresh session/term                 |
| `40001`  | Stale `preview_hash` or optimistic `version` — refresh preview/record and re-confirm                          |
| `22023`  | Invalid parameter, missing manual `p_confirm`, or conflicting idempotency key reuse                           |
| `23505`  | Duplicate normalized category name or duplicate registration/monthly charge                                   |
| `23514`  | Constraint violation (overlap, negative net, waiver > unpaid principal, pre-admission date, inactive student) |
| `P0002`  | Record not found in tenant                                                                                    |

## Phase 06B.2 Payment & Receipt Contract (Approved — Not Yet Implemented)

- **Receipt numbering:** `RCP-YYYY-YY-00001`, `RCP-YYYY-YY-00002`, … using Indian financial year starting **1 April** (`fee_private.indian_financial_year(date)`). Independent locked counter sequence per institute (mirroring `fee_private.student_numbers`). Cancelled receipt numbers are **never reused**.
- **Atomic collection & receipt:** Payment row, split rows, allocation rows, credit ledger updates, charge `paid_principal_paise` / `paid_late_paise` updates, late-fee freeze (`assessed_late_paise` + `late_fee_assessed_at`), and immutable `receipt_snapshots` commit in one transaction under `lock_tenant_write`.
- **Principal vs late fee:** Paying principal must never erase an assessed unpaid late fee.
- **Advance discounts:** Awarded strictly inside Phase 06B.2 when fully funding previously unpaid eligible future tuition months (never pre-awarded during generation).
- **Full reversal:** Reverses the payment and any associated advance discounts atomically; blocks reversal if overpayment credit created by that receipt has already been consumed/refunded.
- **Partial refunds:** Recalculate advance discount eligibility and preview the exact net refundable amount before Admin approval.
- **Accountant future scope (06B.2):** Collect payments, reprint receipts, view student statements, and submit correction requests (Admin approves reversals/refunds).

## Release & Migration Safety

1. Apply strictly after `000100`–`000600` (accounting for pending PR #10 `20261224000400_account_settings.sql`).
2. Run read-only [`supabase/verification/preflight_06b1.sql`](../supabase/verification/preflight_06b1.sql) before executing.
3. Verify encrypted backup including `fee_private` tables (`student_numbers`, `idempotency_requests`, `financial_idempotency_requests`).
4. Do not activate any hosted cron/scheduler until Phase 06B.2 and explicit owner approval.
