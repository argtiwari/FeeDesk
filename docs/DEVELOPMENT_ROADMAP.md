# MyFeeDesk — Development Roadmap & PR Dependency Graph

> **Current baseline:** `main` at `8796458` (2026-12-29).  
> **Target context:** Private beta preparation (staging verification + Phase 06C UI integration).

## 1. Completed Milestones (Merged to `main`)

| Phase | PR     | Merge Commit         | Deliverable                                                             |
| ----- | ------ | -------------------- | ----------------------------------------------------------------------- |
| 01A   | #1     | `3f56737`            | Static Next.js foundation, CI, tokens                                   |
| 01B   | #2     | `e13a0b6`            | Mobile-first interactive demo (`/demo/`)                                |
| 01D.1 | #3     | `1f2ad30`            | Marketing site, folded M brand, SEO, export verification                |
| 01D.2 | #4     | `724c9fa`            | Homepage register simulation, pricing calculator, WhatsApp enquiry flag |
| 02A   | #5     | `20bcf80`            | Supabase foundation (`000100`, `000200`), RLS, limits, numbering        |
| 02C   | #6     | `ec9a5ad`            | Offline staging Auth & Data API security rehearsal                      |
| 03A   | #7     | `9482a45`            | Email/password sign-in & protected static workspace                     |
| 03B   | #8, #9 | `650dfdf`, `6aaedb0` | Registration, PKCE email confirmation, manual approval (`000300`)       |
| 04A   | #11    | `308eab0`            | Student Management & Smart Admission UI prototype (dev-only)            |
| 05A   | #12    | `61c62ac`            | Classes & Batches UI prototype (dev-only, single-batch rule)            |
| 05B.1 | #13    | `a9b8e08`            | Sessions, Classes & Batches DB foundation (`000500`)                    |
| 06A   | #14    | `c657679`            | Fee Management, Collection, Receipts & Ledger UI prototype (dev-only)   |
| 04B.1 | #15    | `b5648f4`            | Student Lifecycle DB, enrollment history, idempotent RPCs (`000600`)    |
| 05B.2 | #16    | `6337dc7`            | Real Classes & Batches frontend integration (flag-gated)                |
| 04B.2 | #17    | `30e10b1`            | Real Student Management frontend integration (flag-gated)               |
| 06B.1 | #18    | `8796458`            | Financial DB schema & monthly fee generation engine (`000700`)          |

---

## 2. Active PR Dependency Graph

```mermaid
flowchart TD
  Main["main (8796458 — through 06B.1 / PR #18)"]
  PR10["PR #10: Phase 03C Account Settings\n(000400 + Edge Function)\nOPEN — ready, awaiting staging gate"]
  PR19["PR #19: Phase 06B.2 Payment Ledger\n(000800, 96db9ef — Independent audit complete)\nDRAFT — CI green"]
  PR20["PR #20: Phase 06B.3 Financial Reports\n(000900, 9f77f64 — stacked on 96db9ef)\nDRAFT — audit complete, CI green"]
  DocsPR["PR #21: Project Handover Docs\n(documentation only)\nDRAFT"]
  CIPR["PR #22: CI reliability (c0c8919) — DRAFT, green"]
  Main --> CIPR
  P06C["Planned: Phase 06C\nReal Fee, Collection, Receipts & Reports UI\n(default-disabled feature flags)"]
  Beta["Planned: Staging E2E & Private Beta Gate\n(000100..000900, backups, SMTP, flags)"]

  Main --> PR10
  Main --> PR19
  PR19 --> PR20
  Main --> DocsPR
  PR10 -.->|"Reconcile 000400 ledger"| Beta
  PR19 --> P06C
  PR20 --> P06C
  P06C --> Beta
```

---

## 3. Exact Next Development Tasks (Priority Order)

### Priority 1 — Close Open Database & Security PRs

1. **PR #10 (`000400`, `6958c6b`) — Account security, settings & logo Edge Function:**
   - Complete owner-side staging verification: real PKCE recovery email, expired/reused link rejection, current-password check, two-device global sign-out, unrelated workspace isolation, private logo upload/replace/remove, audit reconciliation on partial failure.
   - Confirm `000400` migration ordering against `000500`–`000900`.
   - Merge only after owner approval.
2. **PR #19 (`000800`, `96db9ef`) — Payment collection, receipts, credits, refunds & ledger:**
   - Codex audit hardening commit `96db9ef` landed; Validate passed (`52571298179`).
   - Ready for final owner approval & merge.
3. **PR #20 (`000900`, `9f77f64`) — Financial dashboard, reports, pending fees & statements:**
   - Independent audit complete. Validate `52677346869` passed on the audited head.
   - After #19 lands, verify the base and retarget #20 to `main` if needed. Check the diff contains only reporting changes and rerun CI before owner approval.
4. PR #22 (`c0c8919`, draft) passed Validate [52677076977](https://github.com/argtiwari/FeeDesk/actions/runs/52677076977). It raises WebKit to 25 minutes and database to 10 minutes, keeps Chromium at 15 minutes and allows two attempts per install step. Tests run once. The workflow has read-only contents access and no deploy step.

### Priority 2 — Phase 06C Real Financial Frontend Integration

Build on `main` once PR #19 and PR #20 are merged (behind default-disabled build flags, e.g. `NEXT_PUBLIC_FEES_ENABLED`):

1. **Fee Configuration UI:** Connect categories, billing settings (`manual` default), late-fee policy (default OFF), effective-dated fee rules (`student → batch → class`), concessions/scholarships, and selected-month waivers to `000700` RPCs.
2. **Monthly Fee Generation UI:** Paginated preview with stale-`preview_hash` handling, missing-config warnings, explicit Admin confirmation.
3. **Fast Fee Collection UI:** Mobile-first student select → payment form, preview-hash confirmation, split/partial/advance payments, explicit excess-credit toggle, 10-minute duplicate payment warning (**View existing receipt** primary), idempotent retry key handling (`p_request_key`).
4. **On-Demand Receipt Rendering:** Fetch `get_receipt_snapshot` and generate printable/saveable PDFs client-side (A4, A4-dual Parent/Institute copy, A5 default, 80mm thermal) with cancelled watermark, replacement link, and **zero** persistent PDF uploads.
5. **Financial Dashboard, Pending Fees, Statements & Reports:** Wire directly to `000900` RPCs with cursor pagination (`next_cursor`), transaction-event metrics, and separated overdue/current/upcoming/credit totals.
6. **Manual WhatsApp Prefill UI:** Use `get_receipt_share_payload` and `get_pending_reminder_payload` with mandatory preview, missing-contact fallback, and delivery disclaimer.
7. **Correction Requests & Admin Reversals/Refunds:** Accountant submits correction request; Admin approves/rejects reversals and preview-hashed credit/advance refunds.

### Priority 3 — Staging Verification & Private Beta Readiness

1. Apply reviewed migrations `000100` → `000900` on staging only after backup snapshot and preflight scripts (`preflight_05b1`, `preflight_04b1`, `preflight_06b1`, `preflight_06b2`, `preflight_06b3`).
2. Configure automated daily encrypted off-site backups including `fee_private` tables, and verify one isolated restore drill.
3. Configure custom SMTP provider with SPF, DKIM, and DMARC before enabling registration beyond project team emails.
4. Run full two-institute staging smoke tests across Admin and Accountant roles, real Auth sessions, concurrent writes, and receipt reprints.
5. Only after approval, decide feature-flag enablement for staging and private beta.

### Priority 4 — Documentation Hygiene & Commercial Decisions (Deferred)

- Clean up duplicated bullet lines in `docs/database.md` (`00700` section) and stale `(draft)` labels in `docs/student-rpc.md` / `CHANGELOG.md`.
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
