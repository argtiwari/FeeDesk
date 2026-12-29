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
- **All-time identity with `000800`:** Over an unbounded window, `gross_collection_paise - reversals_paise == get_financial_reconciliation.gross_collection_paise` and `net_collection_paise == effective_net_collection_paise`.
- **`month_active_receipt_gross_paise`:** Informational cohort field on `get_financial_dashboard` showing only still-completed receipts issued in the selected month.

| Report / Metric                                                     | Authoritative Attribution Basis                                                                                                                                             |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Daily / monthly / custom collection & method breakdown              | Transaction-event: `payments.paid_on`, reversals by `reversed_at` (IST), refunds by `refunded_on`; `net = gross - reversals - refunds`                                      |
| Class-wise & batch-wise collection                                  | Transaction-event attributed to historical `fee_charges.class_id` & `fee_charges.batch_id` at charge issuance (never rewritten by later student transfers!)                 |
| Accountant-wise collection                                          | Transaction-event attributed to historical `payments.collected_by` & `payments.collector_name` captured at receipt time                                                     |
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
| `get_concessions_report(p_institute_id, p_from_date, p_to_date, p_as_of_date)`                                                                                                        | Admin / Accountant | Separates concession discounts, advance discounts, principal waivers & late-fee waivers (internal notes Admin-only)                                                                                |
| `get_refunds_reversals_report(p_institute_id, p_from_date, p_to_date, p_limit)`                                                                                                       | Admin / Accountant | Credit refunds, advance refunds (with clawback), and reversals (internal reasons Admin-only)                                                                                                       |
| `get_advance_credit_report(p_institute_id, p_as_of_date, p_limit, p_after_student_id)`                                                                                                | Admin / Accountant | Keyset-paginated separation of unallocated credit vs future allocated paid                                                                                                                         |
| `get_pending_reminders_batch(p_institute_id, p_as_of_date, p_class_id, p_batch_id, p_active_filter, p_overdue_only, p_after_student_id, p_limit)`                                     | Admin / Accountant | Parent-safe WhatsApp prefill batch: excludes settled students, future dues, confidential notes & missing contacts (`requires_review: true`, no auto-send)                                          |

## Frontend Integration Notes

1. Render dashboard KPIs directly from `get_financial_dashboard` (`current_outstanding_paise` excludes `upcoming_charges_paise`).
2. Use `next_cursor` (`{ sort_value, student_id }`) on `get_pending_fees_directory`; never download the full roster.
3. For student statements, show `credit_applied` rows as informational memos (`memo_paise`), never as a second credit in running balance totals.
4. For WhatsApp reminders, show `requires_review` preview and surface disclaimer `Opening WhatsApp does not confirm delivery.`
5. Keep behind a default-disabled feature flag until PR #19 and staged migrations (`000700` → `000800` → `000900`) are verified.

## Limitations

- Read-only interfaces only; no export CSV/PDF generators are implemented server-side (future browser generation from paginated RPC reads).
- Class/batch collection reports attribute to the charge's historical class/batch; excess unallocated credit is surfaced separately at the report header (`unallocated_credit_added_paise`).
- Stacked on draft PR #19 (`feat/payment-ledger-database`); rebase/reconcile once PR #19 merges.
