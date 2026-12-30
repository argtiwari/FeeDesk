# MyFeeDesk Financial Dashboard, Reports, Pending Fees & Statements Contract · Phase 06B.3 (`000900`)

Migration: `supabase/migrations/20261231000900_financial_reports.sql`
Depends on: Phase 06B.1 (`000700`) and Phase 06B.2 (`000800`, PR #19 — stacked until merged).

> **Scope note:** Strictly read-only PostgreSQL RPCs + targeted reporting indexes. No payment mutations, pricing changes (Free **49**, Starter **250**, Growth **750**), permanent PDF storage, automatic WhatsApp sending, or hosted migrations.

## Historical Attribution Rules (Transaction-Event Semantics)

All period-scoped dashboard and collection reports follow **transaction-event semantics** matching student statements (`get_student_statement_report` / `get_student_fee_statement`) so every date window is strictly additive and never retroactively erases prior-period collections:

- **`gross_collection_paise`:** ALL payment receipts (`completed` and later-`cancelled`) attributed to `payments.paid_on` (`Asia/Kolkata`).
- **`reversals_paise`:** Cancelled receipts attributed to `(payments.reversed_at AT TIME ZONE 'Asia/Kolkata')::date`.
- **`refunds_paise`:** Refunds attributed to `payment_refunds.refunded_on`.
- **`net_collection_paise`:** `gross_collection_paise - reversals_paise - refunds_paise` (never double-subtracts cancelled payments).
- **All-time identity with `000800`:** Over an unbounded window, `gross_collection_paise == get_financial_reconciliation.event_gross_paise` and `net_collection_paise == effective_net_collection_paise`.
- **`month_active_receipt_gross_paise`:** Informational cohort field on `get_financial_dashboard` showing only still-completed receipts issued in the selected month.

| Report / Metric                                                     | Authoritative Attribution Basis                                                                                                                                             |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Daily / monthly / custom collection & method breakdown              | Transaction-event: `payments.paid_on`, reversals by `reversed_at` (IST), refunds by `refunded_on`; `net = gross - reversals - refunds`                                      |
| Class-wise & batch-wise collection                                  | Transaction-event attributed to historical `fee_charges.class_id` & `fee_charges.batch_id` at charge issuance (never rewritten by later student transfers!)                 |
| Accountant-wise collection                                          | Transaction-event attributed to original collector for receipts and cancellations, approving operator for refunds                                                           |
| Pending dues, overdue & upcoming                                    | Evaluated at `p_as_of_date` (`Asia/Kolkata`). Upcoming (`period_month > current YYYY-MM`) is **strictly excluded** from overdue & payable                                   |
| Discounts (`concession_discounts_paise`, `advance_discounts_paise`) | Both attributed by `fee_charges.due_date` so `concession + advance == total_discounts_paise` identically for every date range                                               |
| Waivers (`fee_waivers`, `late_fee_waivers`)                         | IST date of `created_at`; internal notes redacted for non-Admins                                                                                                            |
| Student credit & advance                                            | Unallocated credit (`student_credit_ledger`) reported separately from future allocated payments (`fee_charges.paid_*` where future); credit-only reversals track net offset |

## Exact RPC Signatures (`public.*`)

All RPCs are `STABLE`, `SECURITY DEFINER`, `set search_path = ''`, granted to `authenticated` only. Expired subscriptions preserve authorized read-only access; anonymous, suspended, and cross-institute callers receive `42501`.

| RPC                                                                                                                                                                                   | Role               | Purpose                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_financial_dashboard(p_institute_id, p_month, p_as_of_date, p_recent_limit)`                                                                                                      | Admin / Accountant | Today & month gross/refunds/reversals/net, current/overdue/upcoming/credit, separated discounts & waivers, pending corrections, Hamilton method breakdown (sums to 100%), recent tx, `is_balanced` |
| `get_pending_fees_directory(p_institute_id, p_as_of_date, p_class_id, p_batch_id, p_active_filter, p_search, p_dues_filter, p_sort, p_after_sort_value, p_after_student_id, p_limit)` | Admin / Accountant | Exact institute/filter totals + wildcard-safe search + stable cursor pagination (`highest_due` / `oldest_overdue`, `active` / `inactive` / `all`)                                                  |
| `get_student_statement_report(p_institute_id, p_student_id, p_from_date, p_to_date, p_redact_internal_notes, p_as_of_date)`                                                           | Admin / Accountant | Opening, chronological transactions with `allocations` & `charge_kind`, non-double-counted `credit_applied` memo, closing, and `net_ledger_balance_paise`                                          |
| `get_collection_report(p_institute_id, p_from_date, p_to_date, p_group_by)`                                                                                                           | Admin / Accountant | `group_by`: `'day' \| 'month' \| 'class' \| 'batch' \| 'accountant' \| 'method' \| 'summary'`; includes `unallocated_credit_added_paise` & `credit_used_offset_paise`                              |
| `get_outstanding_overdue_report(p_institute_id, p_as_of_date, p_group_by, p_active_filter)`                                                                                           | Admin / Accountant | `group_by`: `'class' \| 'batch' \| 'student_status' \| 'period'`; upcoming excluded from overdue & current outstanding                                                                             |
| `get_concessions_report(p_institute_id, p_from_date, p_to_date, p_as_of_date, p_limit, p_after)`                                                                                      | Admin / Accountant | Separates concession discounts, advance discounts, principal waivers & late-fee waivers (internal notes Admin-only)                                                                                |
| `get_refunds_reversals_report(p_institute_id, p_from_date, p_to_date, p_limit, p_after)`                                                                                              | Admin / Accountant | Credit refunds, advance refunds (with clawback), and reversals (internal reasons Admin-only)                                                                                                       |
| `get_advance_credit_report(p_institute_id, p_as_of_date, p_limit, p_after_student_id)`                                                                                                | Admin / Accountant | Keyset-paginated separation of unallocated credit vs future allocated paid                                                                                                                         |
| `get_pending_reminders_batch(p_institute_id, p_as_of_date, p_class_id, p_batch_id, p_active_filter, p_overdue_only, p_after_student_id, p_limit)`                                     | Admin / Accountant | Parent-safe WhatsApp prefill batch: excludes settled students, future dues, confidential notes & missing contacts (`requires_review: true`, no auto-send)                                          |

## Frontend contract

Use the signed-in Supabase client and named arguments. Match the selected membership on every request. Clear cached rows, cursors and contact previews on tenant or account change. Ignore stale responses. Keep reports behind a default-disabled flag until the combined staging rehearsal passes.

### Inputs and result shapes

Each RPC returns one JSON object. Use UUID strings, ISO calendar dates and YYYY-MM periods. Dates are inclusive. Default business date is today in Asia/Kolkata. Render integer paise only after checking Number.isSafeInteger, including negative values. Reject unsafe values before display, export or cursor reuse. Never add percentages or recompute cash from allocations.

```sql
get_financial_dashboard(
  p_institute_id uuid,
  p_month text default null,
  p_as_of_date date default null,
  p_recent_limit integer default 10
)

get_pending_fees_directory(
  p_institute_id uuid,
  p_as_of_date date default null,
  p_class_id uuid default null,
  p_batch_id uuid default null,
  p_active_filter text default 'all',       -- 'all' | 'active' | 'inactive'
  p_search text default null,
  p_dues_filter text default 'pending_now', -- 'pending_now' | 'overdue_only' | 'all_with_ledger'
  p_sort text default 'highest_due',        -- 'highest_due' | 'oldest_overdue'
  p_after_sort_value bigint default null,
  p_after_student_id uuid default null,
  p_limit integer default 50
)

get_student_statement_report(
  p_institute_id uuid,
  p_student_id uuid,
  p_from_date date,
  p_to_date date,
  p_redact_internal_notes boolean default true,
  p_as_of_date date default null
)

get_collection_report(
  p_institute_id uuid,
  p_from_date date,
  p_to_date date,
  p_group_by text default 'day' -- 'day' | 'month' | 'class' | 'batch' | 'accountant' | 'method' | 'summary'
)

get_outstanding_overdue_report(
  p_institute_id uuid,
  p_as_of_date date default null,
  p_group_by text default 'class',      -- 'class' | 'batch' | 'student_status' | 'period'
  p_active_filter text default 'all'    -- 'all' | 'active' | 'inactive'
)

get_concessions_report(
  p_institute_id uuid,
  p_from_date date default null,
  p_to_date date default null,
  p_as_of_date date default null,
  p_limit integer default 50,
  p_after jsonb default null
)

get_refunds_reversals_report(
  p_institute_id uuid,
  p_from_date date,
  p_to_date date,
  p_limit integer default 50,
  p_after jsonb default null
)

get_advance_credit_report(
  p_institute_id uuid,
  p_as_of_date date default null,
  p_limit integer default 50,
  p_after_student_id uuid default null
)

get_pending_reminders_batch(
  p_institute_id uuid,
  p_as_of_date date default null,
  p_class_id uuid default null,
  p_batch_id uuid default null,
  p_active_filter text default 'active',
  p_overdue_only boolean default false,
  p_after_student_id uuid default null,
  p_limit integer default 50
)
```

### Rendering and paging

- Dashboard uses today and month event gross, reversals, refunds and net. Receipt counts and active gross describe the original month cohort. Method percent is gross share (all zero for zero gross). Recent transactions are latest overall, default 10, capped at 50. Treat a false is_balanced as a reconciliation alert.
- Collection returns full-range header totals and rows. Day/month/accountant rows use net_collection_paise. Method rows use net_paise. Summary has no rows. For one year pass the full date range with month or summary, e.g. 2026-04-01 through 2027-03-31. Accountant groups use operator UUID, latest receipt name within the event set, and the approving operator for refund outflows. Refund-only operators have a generic label. Historical class/batch rows reflect charge allocations, including credit settlements. Reconcile sum(allocated_total_paise) + unallocated_credit_added_paise − credit_used_offset_paise − credit_refunds_paise to net. Advance refunds are already in allocation rows.
- Pending directory returns totals and items. Send both next_cursor.sort_value and next_cursor.student_id as p_after_sort_value and p_after_student_id. Sort descending by value then UUID. Search is literal prefix on name or code, or a phone prefix of at least three digits. Use pending_now, overdue_only or all_with_ledger. Class and batch filters follow current enrollment. Outstanding groups follow charge-time enrollment. Use the distinct student_count in totals, never add group counts across periods.
- Advance credit and reminders use items and next_after_student_id in ascending UUID order. Credit and future allocated amounts are separate. Reminders use only the selected, validated Indian contact. Show current_outstanding_paise before credit and payable_now_paise after credit. Never request upcoming amounts. Show requires_review and “Opening WhatsApp does not confirm delivery.” Reconfirm contact, student and amount before an explicit user action. Never automate sending or infer delivery.
- Concessions returns waivers and late_fee_waivers. Refunds/reversals returns refunds and reversals. Each pair shares a **single** page limit across both arrays. Pass next_cursor unchanged as p_after, retaining timestamp precision. Continue even if one array is empty. Totals cover the entire filtered range. Concessions uses charge due dates for net discounts, creation dates for waivers and default bounds 2000-01-01 through 2199-12-31. Its p_as_of_date is reserved and does not change the range.
- All four paged reports default to 50 and clamp to 1–100. Start with omitted cursors, stop on has_more=false. Reset when any filter or date changes or after a write. Pages use live data. Do not repeatedly add page totals or fetch an entire roster for display.
- Statement returns opening_balance_paise, total_debits_paise, total_credits_paise, closing_balance_paise and ordered rows. Opening + debits − credits = closing. Credit application and restoration are signed memos, never cash. Mixed allocations appear only on payment, credit-only allocations on credit_applied. For parent output always request redaction and require redacted=true. Never forward raw staff reports or print private IDs and internal reasons.
- Dues, discounts, late fees and credit use current ledger state. The as-of date classifies periods and evaluates late fees. It cannot reconstruct the state before later edits or waivers. Compare adjacent statements with the same evaluation date and unchanged ledger. Use collection reports for historical cash flows.
- On 42501 clear stale data and refresh authorization. On P0002 show an unavailable record. On 22023 or malformed cursor input reset filters and cursor. On transport errors retry the same read. Never substitute zero or demo totals for errors. Avoid logging report data.

## Rollout

Merge the audited payment dependency first. Reconcile the draft against main and recheck CI before merging reporting. Review the [read-only preflight](../supabase/verification/preflight_06b3.sql), migration ledger, approved payment revision, restore evidence, function ownership, effective grants and index lock window before separate hosted approval. Resolve the outstanding 00400 history first. Test on staging with real sessions and representative query plans. No permanent receipt storage or messaging infrastructure is required.
