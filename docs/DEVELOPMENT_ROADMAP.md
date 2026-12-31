# MyFeeDesk — Development Roadmap

> PRs #22 (CI), #10 (account settings), #19 (payment ledger) and #20 (reports) are integrated into `main`. Start new work from a freshly fetched `origin/main`. The financial frontend remains Phase 06C work. Keep it disabled by default.
> **Target context:** Private beta preparation (staging verification + Phase 06C UI integration).

## 1. Completed Milestones (Merged to `main`)

| Phase  | PR     | Merge Commit         | Deliverable                                                             |
| ------ | ------ | -------------------- | ----------------------------------------------------------------------- |
| 01A    | #1     | `3f56737`            | Static Next.js foundation, CI, tokens                                   |
| 01B    | #2     | `e13a0b6`            | Mobile-first interactive demo (`/demo/`)                                |
| 01D.1  | #3     | `1f2ad30`            | Marketing site, folded M brand, SEO, export verification                |
| 01D.2  | #4     | `724c9fa`            | Homepage register simulation, pricing calculator, WhatsApp enquiry flag |
| 02A    | #5     | `20bcf80`            | Supabase foundation (`000100`, `000200`), RLS, limits, numbering        |
| 02C    | #6     | `ec9a5ad`            | Offline staging Auth & Data API security rehearsal                      |
| 03A    | #7     | `9482a45`            | Email/password sign-in & protected static workspace                     |
| 03B    | #8, #9 | `650dfdf`, `6aaedb0` | Registration, PKCE email confirmation, manual approval (`000300`)       |
| 04A    | #11    | `308eab0`            | Student Management & Smart Admission UI prototype (dev-only)            |
| 05A    | #12    | `61c62ac`            | Classes & Batches UI prototype (dev-only, single-batch rule)            |
| 05B.1  | #13    | `a9b8e08`            | Sessions, Classes & Batches DB foundation (`000500`)                    |
| 06A    | #14    | `c657679`            | Fee Management, Collection, Receipts & Ledger UI prototype (dev-only)   |
| 04B.1  | #15    | `b5648f4`            | Student Lifecycle DB, enrollment history, idempotent RPCs (`000600`)    |
| 05B.2  | #16    | `6337dc7`            | Real Classes & Batches frontend integration (flag-gated)                |
| 04B.2  | #17    | `30e10b1`            | Real Student Management frontend integration (flag-gated)               |
| 06B.1  | #18    | `8796458`            | Financial DB schema & monthly fee generation engine (`000700`)          |
| CI     | #22    | `fbeb63b`            | CI reliability timeouts and bounded install retries                     |
| 03C    | #10    | `b3edb08`            | Account security, PKCE recovery, institute settings & logo (`000400`)   |
| 06B.2  | #19    | `e9d2edf`            | Payment ledger, receipts, credits, refunds & reversals (`000800`)       |
| 06B.3  | #20    | `c8284ff`            | Financial dashboard, reports, pending fees & statements (`000900`)      |
| Docs   | #21    | `63bea97`            | Handover documentation and architecture baseline                        |
| 06C.1A | #23    | disabled merge       | Read-only Fees foundation behind `NEXT_PUBLIC_FEES_ENABLED=false`       |

---

## 2. Repository integration

PRs #22 (CI), #10 (account settings), #19 (payment ledger) and #20 (reports) are integrated into `main`. Start new work from a freshly fetched `origin/main`. The financial frontend remains Phase 06C work. Keep it disabled by default.

## 3. Next development tasks

### Priority 1 — Hosted readiness

**Hosted staging remains separate.** Compare the hosted migration ledger with the repository, verify recovery of Auth, Storage, grants and app data, then test PKCE recovery, expired links, two-device logout and logo failure handling. Obtain explicit approval before any hosted migration or activation.

### Priority 2 — Phase 06C Real Financial Frontend Integration

Build on `main` (behind default-disabled build flags, e.g. `NEXT_PUBLIC_FEES_ENABLED`):

1. **Fee Configuration UI:** Connect categories, billing settings (`manual` default), late-fee policy (default OFF), effective-dated fee rules (`student → batch → class`), concessions/scholarships, and selected-month waivers to `000700` RPCs.
2. **Monthly Fee Generation UI:** Paginated preview with stale-`preview_hash` handling, missing-config warnings, explicit Admin confirmation.
3. **Phase 06C.1A (PR #23, disabled merge):** Read-only `Fees` foundation behind default-disabled `NEXT_PUBLIC_FEES_ENABLED` (`get_fee_configuration` + `plan_usage`). Target display labels (**L2**) deferred to **Phase 06C.1C**; **H1** (`fee_rules.note`, Admin-only policy already approved) remains unresolved pending the **human backend engineer**. **Step A2/A2.1 (PR #24, merged disabled `5efc770`):** Hardens plain HTTP 401/403 handling (`callFeeRpc` + parallel precedence) and initial client `FinancialIntentManager`. **PR #26 (merged disabled `2d8fa89`):** Isolated billing settings editor foundation. **Step A2.2/A2.3 (PR #25, merged disabled `3064697`):** Unified `TabCoordinator` architecture accepted; controlled operation-specific adapter development conditionally approved. **Step A2.4 / A2.4.1 (draft PR #28 — pending focused independent acceptance):** Addresses `A23-*` and `A24-*` (full settlement tombstone identity, pure atomic reconciliation, fail-closed ambiguous same-slot conflicts, and fixture/docs accuracy). **Real authenticated financial writes and hosted activation remain NOT APPROVED** pending PR #28 acceptance, H1, authoritative backend outcome lookup, lost-key reconciliation, cross-device duplicate-payment prevention, live PG commit-loss verification, and hosted staging/DR verification. **M2**/**M3** residuals remain server-authoritative / deferred.
4. **Fast Fee Collection UI (future Phase 06C):** Mobile-first student select → payment form, preview-hash confirmation, split/partial/advance payments, explicit excess-credit toggle, 10-minute duplicate payment warning (**View existing receipt** primary), hardened idempotent retry key handling (`p_request_key`).
5. **On-Demand Receipt Rendering:** Fetch `get_receipt_snapshot` and generate printable/saveable PDFs client-side (A4, A4-dual Parent/Institute copy, A5 default, 80mm thermal) with cancelled watermark, replacement link, and **zero** persistent PDF uploads.
6. **Financial Dashboard, Pending Fees, Statements & Reports:** Wire directly to `000900` RPCs with cursor pagination (`next_cursor`), transaction-event metrics, and separated overdue/current/upcoming/credit totals.
7. **Manual WhatsApp Prefill UI:** Use `get_receipt_share_payload` and `get_pending_reminder_payload` with mandatory preview, missing-contact fallback, and delivery disclaimer.
8. **Correction Requests & Admin Reversals/Refunds:** Accountant submits correction request; Admin approves/rejects reversals and preview-hashed credit/advance refunds.

### Priority 3 — Staging Verification & Private Beta Readiness

1. Apply reviewed migrations `000100` → `000900` on staging only after backup snapshot and preflight scripts (`preflight_05b1`, `preflight_04b1`, `preflight_06b1`, `preflight_06b2`, `preflight_06b3`).
2. Configure automated daily encrypted off-site backups including `fee_private` tables, and verify one isolated restore drill.
3. Configure custom SMTP provider with SPF, DKIM, and DMARC before enabling registration beyond project team emails.
4. Run full two-institute staging smoke tests across Admin and Accountant roles, real Auth sessions, concurrent writes, and receipt reprints.
5. Only after approval, decide feature-flag enablement for staging and private beta.

### Priority 4 — Documentation Hygiene & Commercial Decisions (Deferred)

- Finalize tier feature eligibility (`src/lib/feature-config.ts`) after product completion.
- Confirm launch pricing (current approved limits stay **Free 49 / Starter 250 / Growth 750**).

---

## 4. Explicitly Out of Scope for MVP

Per `AGENTS.md`, do **not** implement without explicit new authorization:

- Student login or parent portal
- Online payment gateway integration
- Automated WhatsApp Business API sending
- Subscription billing automation
- Advanced super-admin dashboard
- Attendance management
- Native mobile applications
- AI chatbot
- Hostel or transport management modules
- Student photo storage (explicitly removed from MVP)
- Permanent receipt PDF / image storage
