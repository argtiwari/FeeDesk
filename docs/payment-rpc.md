# MyFeeDesk Payment, Receipt, Credit, Refund & Ledger Contract · Phase 06B.2 (`000800`)

Migration: `supabase/migrations/20261230000800_payment_ledger.sql`

> **Scope note:** Phase 06B.2 implements transactional payment recording, splits, charge allocations, advance payment discounts, immutable receipt snapshots, traceable credit ledger, refunds (credit & multi-step advance refunds), correction requests, Admin reversals, statements, reconciliation, and WhatsApp sharing data contracts. **No hosted migrations, payment gateways, automated WhatsApp APIs, or permanent receipt PDF/image storage are enabled.**

## Schema Overview

| Table                                | Purpose                                                                                 | Immutability                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `public.institute_receipt_profiles`  | Optional institute display details & logo path reference (no data URIs)                 | Admin upsert with optimistic `version`                                  |
| `public.payments`                    | Payment header, FY receipt number, immutable `advance_discount_policy_snapshot`, totals | Amounts/policy/facts immutable; only cancellation & replacement overlay |
| `public.payment_splits`              | Cash / UPI / Bank Transfer / Cheque / Other method breakdown                            | Strictly append-only                                                    |
| `public.payment_allocations`         | Per-charge principal, late fee & advance discount allocation                            | Strictly append-only; unique `(institute_id, payment_id, charge_id)`    |
| `public.receipt_snapshots`           | Structured JSONB historical receipt snapshot (`currency = 'INR'`)                       | Strictly append-only; rejects `data:application/pdf` / `data:image/`    |
| `public.student_credit_ledger`       | Traceable credit movements (`created`, `applied`, `refunded`, reversals)                | Strictly append-only                                                    |
| `public.payment_refunds`             | Authorized credit & advance refunds (`RFD-YYYY-YY-00001`)                               | Strictly append-only                                                    |
| `public.payment_refund_items`        | Per-charge refund principal & discount clawback breakdown                               | Strictly append-only                                                    |
| `public.payment_correction_requests` | Accountant correction queue (max 1 pending per payment)                                 | Admin resolves (`approved_reversed` / `rejected`)                       |
| `fee_private.receipt_numbers`        | Locked per-institute, per-FY receipt counter (`RCP-YYYY-YY-00001`)                      | Internal schema only                                                    |
| `fee_private.refund_numbers`         | Locked per-institute, per-FY refund counter (`RFD-YYYY-YY-00001`)                       | Internal schema only                                                    |

Zero `bytea` columns, zero base64 PDF blobs, and zero permanent receipt files exist in PostgreSQL or Supabase Storage.

## Write lock order

1. `fee_private.lock_student_write(p_institute_id, admin_only)` (`institute_subscriptions FOR UPDATE` then active membership `FOR SHARE NOWAIT`)
2. `public.students FOR UPDATE`
3. `public.institute_billing_settings FOR SHARE`
4. `public.fee_charges FOR UPDATE` (`ORDER BY id ASC`)
5. `public.payments FOR UPDATE` (`ORDER BY id ASC`)
6. `fee_private.receipt_numbers` / `fee_private.refund_numbers FOR UPDATE`

A correction decision locks the pending request after membership. Collection, refund and reversal check term expiry again after acquiring the student and financial row locks. Credit history uses ledger sequence order within the serialized tenant writes.

Use named RPCs for member reads. Authenticated direct payment reads require an explicit safe column list. Payment notes and reversal reasons are excluded. Only Admins can read refund and correction rows directly. Accountants receive redacted statements and can submit corrections.

## Exact RPC Signatures (`public.*`)

All mutating RPCs are `SECURITY DEFINER`, `set search_path = ''`, enforce actor-scoped SHA-256 idempotency in `fee_private.financial_idempotency_requests`, and emit non-PII events to `public.financial_audit_logs`.

| RPC                                                                                                                                                                                                                                                                  | Who                | Purpose                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `upsert_institute_receipt_profile(p_institute_id, p_request_key, p_expected_version, p_display_name, p_address, p_phone, p_email, p_logo_ref, p_receipt_footer, p_show_powered_by)`                                                                                  | Admin              | Save institute display profile & logo reference (rejects `data:`/`blob:` URIs)                                      |
| `preview_payment_collection(p_institute_id, p_student_id, p_splits, p_allocation_mode, p_manual_allocations, p_apply_credit, p_include_future)`                                                                                                                      | Admin / Accountant | Authoritative preview with allocations, advance discount, credit, balances, `duplicate_warning`, and `preview_hash` |
| `collect_payment(p_institute_id, p_request_key, p_student_id, p_splits, p_allocation_mode, p_manual_allocations, p_apply_credit, p_include_future, p_expected_preview_hash, p_confirm, p_confirm_excess_credit, p_confirm_duplicate, p_note, p_replaces_payment_id)` | Admin / Accountant | Atomic payment collection + receipt snapshot + credit ledger + late-fee freeze                                      |
| `request_payment_correction(p_institute_id, p_request_key, p_payment_id, p_reason)`                                                                                                                                                                                  | Admin / Accountant | Queue correction request (unique pending per payment)                                                               |
| `reverse_payment(p_institute_id, p_request_key, p_payment_id, p_expected_version, p_reason_code, p_reason, p_parent_label, p_confirm)`                                                                                                                               | Admin              | Immutable reversal restoring charges, advance discounts, and credit (chronology-safe)                               |
| `resolve_payment_correction(p_institute_id, p_request_key, p_request_id, p_expected_version, p_action, p_resolution_note, p_parent_label, p_confirm)`                                                                                                                | Admin              | Approve & reverse (`approve_reverse`) or `reject` a correction request                                              |
| `preview_payment_refund(p_institute_id, p_student_id, p_refund_kind, p_amount_paise, p_source_payment_id, p_source_charge_id)`                                                                                                                                       | Admin              | Preview credit refund or advance payment refund with exact discount clawback & `preview_hash`                       |
| `approve_payment_refund(p_institute_id, p_request_key, p_student_id, p_refund_kind, p_amount_paise, p_method, p_reason, p_expected_preview_hash, p_source_payment_id, p_source_charge_id, p_reference, p_parent_label, p_confirm)`                                   | Admin              | Record authorized refund, `payment_refund_items`, credit movement or charge adjustment                              |
| `get_student_account_summary(p_institute_id, p_student_id, p_as_of_date)`                                                                                                                                                                                            | Admin / Accountant | Separates overdue, current payable, upcoming, credit, future paid, and net ledger balance                           |
| `get_receipt_snapshot(p_institute_id, p_payment_id)`                                                                                                                                                                                                                 | Admin / Accountant | Immutable snapshot + live cancellation/replacement overlay (internal reason Admin-only)                             |
| `get_payment_history(p_institute_id, p_student_id, p_limit, p_after_paid_at, p_after_id)`                                                                                                                                                                            | Admin / Accountant | Bounded keyset pagination (`1..100`), newest first                                                                  |
| `get_student_fee_statement(p_institute_id, p_student_id, p_from_date, p_to_date, p_redact_internal_notes, p_as_of_date)`                                                                                                                                             | Admin / Accountant | Opening balance, chronological ledger rows, closing balance (forced redacted for non-Admin)                         |
| `get_financial_reconciliation(p_institute_id, p_from_date, p_to_date)`                                                                                                                                                                                               | Admin / Accountant | Gross collection, cancellations, refunds, net effective collection, method split & `is_balanced`                    |
| `get_receipt_share_payload(p_institute_id, p_payment_id)`                                                                                                                                                                                                            | Admin / Accountant | Parent-safe WhatsApp prefill data (no auto-send, no public URLs, no internal notes)                                 |
| `get_pending_reminder_payload(p_institute_id, p_student_id, p_as_of_date)`                                                                                                                                                                                           | Admin / Accountant | Pending dues reminder prefill excluding upcoming charges (`has_pending_dues = false` when settled)                  |

## Receipt Storage & On-Demand Regeneration Contract

1. **Zero persistent PDF storage:** PostgreSQL stores only structured payment rows + immutable `receipt_snapshots.snapshot` JSONB (`template_version = 1`, `currency = 'INR'`).
2. **Browser rendering:** Future frontend fetches `get_receipt_snapshot` and renders temporary PDFs client-side in:
   - A4 single copy
   - A4 dual copy (`Parent Copy` + `Institute Copy`, same receipt number, dotted cut line)
   - A5 single copy (default)
   - 80mm thermal receipt
3. **Immutability:** Editing student names, transferring batches, changing fee rules, or updating institute branding never alters prior `receipt_snapshots`. Cancelled receipts expose `status = 'cancelled'`, `original_amount_paise`, `effective_received_paise = 0`, `cancelled_at`, `cancelled_by_name`, `cancellation_parent_label`, and `replacement_receipt_no` separately.

## WhatsApp Sharing Contract (Data-Only)

- **Receipt sharing (`get_receipt_share_payload`):** Uses `students.whatsapp_mobile` when `whatsapp_same = false`, else `students.mobile` (`contact_source` reports which; `has_contact` handles missing numbers safely). Returns `share_kind` (`payment_receipt` vs `cancelled_receipt_notice`), `can_share_as_payment_receipt` (`false` for cancelled payments), `cancellation_parent_label`, `replacement_receipt_no`, `requires_review: true`, and `disclaimer: 'Opening WhatsApp does not confirm delivery.'`.
- **Pending reminders (`get_pending_reminder_payload`):** Excludes future/upcoming periods from `pending_periods` and `payable_now_paise`. Returns `has_pending_dues: false` and `can_send_reminder: false` for settled students or students missing an authorized contact.
- **Privacy:** Never includes internal waiver reasons, `payments.note`, `reversal_reason`, or permanent public receipt URLs.

## Refund & Policy Provenance Rules

- **Source payment allocation cap:** `advance_payment_refund` is strictly capped to `min(charge.paid_principal_paise, source_allocation.principal_paise - already_refunded_from_source_payment)`. A refund against Payment A can never consume principal paid by Payment B on the same charge.
- **Historical advance discount policy:** `payments.advance_discount_policy_snapshot` (`settings_version`, `min_months`, `bps`) is immutable and used for all future partial-refund recalculations — later changes or disabling of live `institute_billing_settings` never alter historical refund or reversal calculations.

## Financial Reconciliation Formula

`is_balanced` verifies:

- `sum(fee_charges.paid_principal_paise) == sum(completed payment_allocations.principal_paise) - sum(advance_payment_refunds.amount_paise)`
- `sum(fee_charges.paid_late_paise) == sum(completed payment_allocations.late_fee_paise)`
- Each student's credit is nonnegative. Each receipt reconciles to its splits and allocated principal plus late fees equals fresh funds plus credit used less credit added.
- All-time completed receipts less refunds equal paid principal plus paid late fees plus outstanding credit.

For a selected IST date range use **event totals**. The formula is `effective_net_collection_paise = event_gross_paise - reversals_paise - total_refunds_paise`. A ₹500 receipt on March 31 cancelled April 1 contributes +₹500 to March and −₹500 to April. Credit-only settlement contributes zero fresh funds.

For compatibility, `gross_collection_paise` and `by_method_paise` in this RPC describe still-completed receipts by payment date. Adding `cancelled_receipts_original_paise` gives event gross. Never subtract reversals from the completed-only figure. Phase 06B.3 collection reports call event gross `gross_collection_paise`. Reconciliation checks and charge and credit totals always cover the full ledger.

For credit refunds omit both source IDs. For advance refunds provide the original payment and charge IDs. Principal paid by another receipt cannot preserve the original receipt's advance discount threshold. A refund after a separate repayment must still use the remaining funds from the source receipt.

## Error Handling

| SQLSTATE | Meaning                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `42501`  | Unauthorized, suspended, expired write, or direct table mutation blocked                                                              |
| `55P03`  | Membership change in progress. Reload authorization before retrying.                                                                  |
| `40001`  | Stale `preview_hash` or optimistic `version` — refresh preview/record                                                                 |
| `22023`  | Missing confirmation, missing excess-credit confirmation, invalid split/method, or conflicting idempotency key                        |
| `23505`  | Duplicate pending correction request or unique receipt/refund violation                                                               |
| `23514`  | Duplicate 10-min payment warning without confirmation, chronological credit shortfall, overpay, over-refund, or reversal after refund |
| `P0002`  | Record not found in tenant                                                                                                            |

## Frontend Integration Notes (Future Phase 06B.3)

1. Always call `preview_payment_collection` before rendering confirmation; send exact `preview_hash` to `collect_payment`.
2. Show separate explicit toggles/confirmations for:
   - Recording payment (`p_confirm`)
   - Holding excess as student credit (`p_confirm_excess_credit`)
   - Continuing past 10-minute matching payment warning (`p_confirm_duplicate`) — keep **View existing receipt** as the primary action.
3. Pass a fresh UUID/random `p_request_key` (`8..128` chars) per user action and reuse it ONLY on network retry of the identical payload.
4. Keep `receipt_snapshots` rendering purely client-side; do not upload generated PDFs to Supabase Storage.
5. Keep behind a default-disabled feature flag until staged verification of `000700` + `000800` is complete.
