# MyFeeDesk — Canonical Business & Financial Rules

> **Authority:** Synthesizes binding rules from `AGENTS.md`, `src/lib/pricing.ts`, `docs/database.md`, `docs/student-rpc.md`, `docs/fee-rpc.md`, and merged PRs #19 (`000800`) and #20 (`000900`).

---

## 1. Subscription Plans & Approved Capacities

Single source of truth for frontend: [`src/lib/pricing.ts`](../src/lib/pricing.ts). Matching DB catalog: `public.subscription_plans` (`20261224000100_foundation.sql`).

| Plan        | Active Students | Admins | Accountants |              Monthly |                  Yearly |
| ----------- | --------------: | -----: | ----------: | -------------------: | ----------------------: |
| **Free**    |          **49** |      1 |           0 |       ₹0 (`0` paise) |          ₹0 (`0` paise) |
| **Starter** |         **250** |      1 |           1 | ₹499 (`49900` paise) | ₹4,999 (`499900` paise) |
| **Growth**  |         **750** |      1 |           3 | ₹999 (`99900` paise) | ₹9,999 (`999900` paise) |

- **Starter limit is 250** — the earlier proposed reduction to 199 was **explicitly cancelled** by the owner.
- Only **active** students count toward plan capacity; inactive history is retained indefinitely.
- **Expired / suspended / future terms:** Writes are blocked (`42501`); authorized reads remain available for viewing/export. Expiry never deletes data or silently downgrades plans.
- Feature-to-tier packaging is intentionally **deferred** (`src/lib/feature-config.ts`). Do not hardcode plan names to feature flags.

---

## 2. Dates, Timezone & Arithmetic

- **Business timezone:** `Asia/Kolkata` (IST) for all admission dates, session windows, due dates, billing months, reversal dates, and daily dashboard buckets.
- **Indian Financial Year:** Starts **1 April** (e.g., `2026-03-31` → `2025-26`; `2026-04-01` → `2026-27`).
- **Integer paise only:** Never use floating-point math for money. Every stored and computed INR amount is an integer number of paise (`bigint`/`integer`, `>= 0` for charges/amounts).
- **Rounding:** Deterministic **half-up** integer division (`fee_private.round_half_up_div` in SQL; `roundHalfUpDiv` in `src/lib/fee-math.ts`).

---

## 3. Students, Classes & Batches (`000500`, `000600`)

- **Permanent identity:** Internal `uuid` (`students.id`) + immutable per-institute `student_id` (case-insensitive unique, auto-assigned `STU-0001`, `STU-0002`, … or Admin-supplied imported code). Never reuse or overwrite existing codes.
- **Identifiers kept distinct:**
  - `student_id`: permanent system identifier.
  - `admission_number`: optional institute-defined identifier.
  - `roll_number`: optional class/session identifier.
- **No student photo storage in MVP:** Display initials on screen; print an empty physical passport-photo box on A4 admission forms.
- **Single-active-batch rule:** Every active student belongs to **at most one active batch** at any time. No simultaneous multi-batch enrollment.
- **Hierarchy integrity:** Batch belongs to a class in the same `(institute_id, session_id)`. Active enrollments/transfers/reactivations require an active batch, active class, and **open** session (dated inclusive endpoints in IST, or ongoing). Archiving an ancestor closes admissions without rewriting descendant statuses or deactivating students. Restoring an ancestor never auto-reopens explicitly archived children.
- **Default batch:** Maximum **one** active default batch per class.
- **Transfers at full plan capacity:** Moving an active student between batches does not change active student count, so transfers succeed even at 49/49 (Free), 250/250 (Starter), or 750/750 (Growth) if the destination batch has space.
- **Duplicates vs siblings:** Never make guardian mobile globally unique. Legitimate siblings sharing a mobile number are always allowed. Probable duplicates (same normalized name + phone across active **and** inactive records) require explicit `p_confirm_duplicate = true`.
- **Indian mobile validation:** 10 digits starting `6–9` (optional `+91` or trunk `0` normalized). Alternate mobile must differ from primary.
- **Append-only enrollment history:** `student_enrollment_events` never fabricates dates. Pre-existing legacy students receive `baseline` rows with `effective_date = null` and `actor_id = null`.
- **No hard deletion:** Deactivate students with reason code (`2..80` chars) and effective date; preserve full history.

---

## 4. Fee Rules, Joining & Monthly Generation (`000700`)

- **Fee priority order:**
  1. Individual `student` fee agreement rule
  2. `batch` override rule
  3. `batches.monthly_fee_paise` default _(tuition only)_
  4. `class` rule
  5. `classes.monthly_fee_paise` default _(tuition only)_
- **Explicit zero vs missing config:** Configured `0` creates a `₹0` charge (`explicit_zero`). Missing rules + `NULL` defaults report `missing_config` — never silently billed as `₹0`.
- **Immutability:** Changing fee defaults or rules applies **prospectively only**. Already-generated `fee_charges` never change.
- **Joining & billing modes:** Calendar month or admission-anniversary cycle; `full`, `pro_rata` (half-up), or `next_month` first month; configurable free last `N` days (`0..28`). Clamped day-of-month handles Feb 28, leap Feb 29, 30-day months, and April 1 FY transitions.
- **Mid-month batch transfer rule:** If a student transfers mid-month (e.g., 15 Jan from `₹1,000` batch to `₹1,500` batch), **the current period retains `₹1,000`** and the **next period uses `₹1,500`** (resolved via `student_enrollment_events`).
- **Inactive period rule:** Never bill before `admitted_on`. Never auto-generate future charges for inactive students. Skip full-period deactivation gaps (`inactive_during_period`) even if generated after reactivation.
- **Duplicate prevention:** Partial unique indexes block duplicate `(institute_id, student_id, category_code, period_month)` monthly tuition charges and duplicate `(institute_id, student_id, category_code)` registration charges.
- **Generation mode policy:** `manual` is the default and requires explicit Admin confirmation (`p_confirm = true`) + valid `preview_hash` (`40001` if stale). `automatic` execution via public RPC is denied (`42501`); internal `fee_private.execute_automatic_fee_generation` is revoked from all roles and requires persisted `generation_mode = 'automatic'`. No cron/scheduler is active.
- **Concessions & waivers:**
  - Fixed, percentage (`1..10000` bps), or full scholarship; overlapping active concessions on the same student/category are rejected. Sibling suggestions require explicit Admin approval.
  - Use **selected-month waivers** instead of a separate fee-freeze module.
  - `discount_paise + waiver_paise <= original_paise`; `paid_principal_paise <= original_paise - discount_paise - waiver_paise`.
- **Late fees (default OFF):** Versioned, append-only policies snapshotted onto each charge. Linear non-compounding fixed or daily fee with grace period and optional cap. Zero late fee on fully waived months. Paying principal never erases an assessed unpaid late fee. Frozen on first payment or late-fee waiver.

---

## 5. Payments, Receipts, Credits, Refunds & Reversals _(PR #19 — `000800`, `96db9ef`, merged)_

- **Receipt numbering:** `RCP-YYYY-YY-00001`, `RCP-YYYY-YY-00002`, … per institute per Indian FY (`1 April`), derived **after** lock waits. Concurrency-safe locked counter. **Cancelled receipt numbers are never reused.**
- **Refund numbering:** `RFD-YYYY-YY-00001`, … per institute per Indian FY.
- **Zero persistent PDFs:** Store structured payment rows + immutable JSONB `receipt_snapshots` only. Render A4, A4-dual (`Parent Copy` + `Institute Copy`, same receipt number), A5 (default), and 80mm thermal copies client-side on demand.
- **Payment methods & input checks (`96db9ef`):** `Cash`, `UPI`, `Bank Transfer`, `Cheque`, `Other`, plus split payments. Zero/negative splits, manual future allocations when `p_include_future = false`, and empty zero-fund/zero-credit settlements are rejected (`22023`).
- **Preview hash & actor-bound idempotency (`96db9ef`):** `preview_hash` binds balances (`[prev_dues, current, future]`) and `include_future` so stale totals fail with `40001`. Request keys are actor-bound (`42501` on cross-actor replay).
- **Allocation:** Oldest eligible dues first or manual selection; never double-allocate or overpay a charge. Excess becomes unallocated student credit **only with explicit confirmation**.
- **Duplicate payment warning:** Warn when matching student + amount occurred within 10 minutes; keep **View existing receipt** as the primary action, **Continue anyway** as deliberate secondary. Distinct from `p_request_key` idempotency.
- **Advance discounts & provenance (`96db9ef`):** Awarded strictly when fully funding previously unpaid eligible future tuition months (rounded once per payment, preserving `0`-paise incremental lines). Each payment snapshots its applicable policy in immutable `payments.advance_discount_policy_snapshot`. On partial refund, **only remaining funds from that source receipt** preserve qualifying months — a later top-up/repayment from another receipt cannot undo discount clawback.
- **Source-payment refund cap & `credit_refund` rules (`96db9ef`):** `credit_refund` must omit **both** `source_payment_id` and `source_charge_id`. `advance_payment_refund` against Payment A can **never** exceed `min(charge.paid_principal_paise, payment_A_allocation.principal_paise - already_refunded_from_payment_A)`.
- **Immutability & reversals (`96db9ef`):** `payments_immutable` locks `created_at` and all cancellation overlay fields once cancelled. Never hard-delete payments. Cancelled receipts show `status = 'cancelled'`, original amount, `effective_received_paise = 0`, cancellation timestamp/actor/reason (internal reason Admin-only), and replacement receipt link if issued. Reversal blocked if overpayment credit created by that receipt was spent/refunded, or if partial refunds exist on it. `resolve_payment_correction` logs `APPROVE_REVERSE` to `financial_audit_logs`.
- **Reconciliation (`get_financial_reconciliation`, `96db9ef`):**
  - Event totals: `effective_net_collection_paise = event_gross_paise - reversals_paise - total_refunds_paise` (compatibility fields `gross_collection_paise` and `by_method_paise` stay completed-only; `event_gross_paise = gross_collection_paise + cancelled_receipts_original_paise`; **never** subtract reversals from completed-only gross).
  - Strengthened `is_balanced`: verifies per-student credit `>= 0`, per-payment splits equal `total_received_paise`, per-payment `total_received + credit_used - credit_added` equals sum of allocations, and all-time completed receipts minus refunds equal `paid_principal + paid_late + net_credit`.

---

## 6. Financial Reporting & Balance Semantics _(PR #20 — `000900`, merged)_

- **Clear balance separation (never mix future dues into overdue/payable):**
  - **Overdue:** Unpaid charges from periods strictly before the current IST month (or past due date as defined by `p_as_of_date`).
  - **Current payable / Outstanding:** Unpaid **overdue + current period** dues. **Excludes upcoming charges.**
  - **Upcoming charges:** Future `period_month > current YYYY-MM`.
  - **Unallocated credit:** Available balance in `student_credit_ledger` (separate from future allocated payments).
  - **Net ledger balance:** Full chronological statement balance including upcoming charges and credit.
- **Transaction-event reporting semantics (`000900`):**
  - `gross_collection_paise`: ALL receipts (completed & later-cancelled) attributed to `payments.paid_on` (IST).
  - `reversals_paise`: Cancelled receipts attributed to `(payments.reversed_at AT TIME ZONE 'Asia/Kolkata')::date`.
  - `refunds_paise`: Refunds attributed to `payment_refunds.refunded_on`.
  - `net_collection_paise = gross_collection_paise - reversals_paise - refunds_paise` (strictly additive across date windows; never double-subtracts cancellations).
  - **All-time identity with `000800` (`96db9ef`):** Over an unbounded window, `000900`'s `gross_collection_paise` equals `000800`'s `event_gross_paise`, `gross - reversals == 000800.gross_collection_paise` (completed-only compatibility field), and `net == effective_net_collection_paise`.
- **Historical attribution:** Class/batch reports attribute to the charge's `class_id`/`batch_id` at issuance (not rewritten by later transfers). Accountant reports attribute to `payments.collected_by`/`collector_name` captured at receipt time. Discounts separate `concession_discounts_paise` and `advance_discounts_paise`, both by `fee_charges.due_date`. Waivers are attributed by IST date of `created_at`.

---

## 7. Manual WhatsApp Sharing Rules

- **No automated WhatsApp API in MVP.** Click-to-chat opens a pre-filled draft; the user manually chooses whether to send.
- **Always disclose:** `"Opening WhatsApp does not confirm delivery."`
- **Privacy & safety:**
  - Exclude confidential internal notes, waiver hardship reasons, and reversal internal notes.
  - Exclude future/upcoming dues from pending fee reminders.
  - Settled students yield `has_pending_dues = false` / `can_send_reminder = false`.
  - Cancelled receipts return `share_kind = 'cancelled_receipt_notice'` and `can_share_as_payment_receipt = false`.
  - Missing WhatsApp/primary mobile handled safely without crashing.
