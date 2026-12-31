# MyFeeDesk — AI Developer Handover Guide

> **Purpose:** Enable any future AI coding agent or human developer to safely resume MyFeeDesk development **without access to prior chat conversations**.  
> PRs #22 (CI), #10 (account settings), #19 (payment ledger) and #20 (reports) are integrated into `main`. Start new work from a freshly fetched `origin/main`. The financial frontend remains Phase 06C work. Keep it disabled by default.

## Collaboration and evidence

Anurag is the founder and final decision maker. Antigravity implements approved changes. Codex independently reviews diffs, financial correctness and CI. The human backend collaborator (6+ years of experience) advises on schema design, transactions and migration ordering. Fetch current heads, coordinate file ownership and preserve every contributor's local and remote work. Use isolated worktrees for integration checks.

See [completed independent audits](../PROJECT_STATUS.md#completed-independent-audits) for historical evidence. Review changes or new evidence without repeating unchanged audits. Phase 06C is the next development phase after integration approval.

PR #22 (`c0c8919`, merged) passed Validate [52677076977](https://github.com/argtiwari/FeeDesk/actions/runs/52677076977). It raises WebKit to 25 minutes and database to 10 minutes, keeps Chromium at 15 minutes and allows two attempts per install step. Tests run once. The workflow has read-only contents access and no deploy step.

## 1. First Steps Before Any Task

1. Read [`AGENTS.md`](../AGENTS.md) completely — it contains binding rules on scope, finances, security, UI, testing, and approvals.
2. Read [`PROJECT_STATUS.md`](../PROJECT_STATUS.md) and [`docs/BUSINESS_RULES.md`](BUSINESS_RULES.md).
3. Inspect live repository state before making assumptions:
   ```sh
   git fetch origin --prune
   git worktree list
   git status -sb
   git log -n 10 --oneline origin/main
   gh pr list --repo argtiwari/FeeDesk --state open
   ```
4. **Never work directly in a dirty or unrelated worktree.** Create a new isolated Git worktree and branch from `origin/main` (or the requested base branch) for every phase.
5. **Check evidence status:** Clearly distinguish:
   - **Verified (repo / CI):** directly inspected in files, git history, or GitHub Actions logs.
   - **Owner-reported (hosted staging):** previously reported by the owner; do **not** claim re-verified unless re-run.
   - **Planned:** approved architecture or roadmap not yet merged.

---

## 2. Hard Safety Boundaries (Never Violate)

- **Do NOT merge into `main`**, mark draft PRs ready, or deploy to production without explicit owner approval.
- **Do NOT access hosted Supabase**, run `db push --linked`, run `db reset`, modify live data, or trigger production emails unless explicitly authorized.
- **Do NOT modify previously applied migration files** (`supabase/migrations/*.sql`). Always add a new timestamped migration.
- **Do NOT disturb unrelated branches or PRs.** (PR #10 `b3edb08`, PR #19 `e9d2edf`, PR #20 `c8284ff`, PR #21 `63bea97`, and PR #22 `fbeb63b` are already merged into `main`.)
- **Do NOT commit secrets, credentials, `.env.local`, service-role keys, screenshots, PDFs, or real personal/student data.**
- **Do NOT add student photo storage**, permanent receipt PDF storage, payment gateways, automated WhatsApp APIs, subscription billing, or Vercel-specific dependencies.
- **Do NOT alter approved student capacities:** **Free 49, Starter 250, Growth 750.** (The earlier proposed Starter 199 change was **cancelled**.)
- **Do NOT hardcode plan tiers to features** in `src/lib/feature-config.ts`; pricing/tier packaging is deferred.

---

## 3. Repository baseline

PRs #22 (CI), #10 (account settings), #19 (payment ledger) and #20 (reports) are integrated into `main`. Start new work from a freshly fetched `origin/main`. The financial frontend remains Phase 06C work. Keep it disabled by default. Preserve uncommitted work and use a separate branch for each task. Check current PRs and coordinate ownership before editing.

## 4. Critical Gotchas for Future Agents

1. **Hosted staging remains separate.** Compare the hosted migration ledger with the repository, verify recovery of Auth, Storage, grants and app data, then test PKCE recovery, expired links, two-device logout and logo failure handling. Obtain explicit approval before any hosted migration or activation.

2. **Reporting naming alignment** — PRs #19 and #20 are both merged into `main`. `000800` `get_financial_reconciliation` names event gross `event_gross_paise` (keeping `gross_collection_paise` completed-only for compatibility), while `000900` `get_collection_report` calls event gross `gross_collection_paise`. Handle this distinction explicitly in Phase 06C UI integration.
3. **Production export excludes `*.dev.tsx`:** Development prototypes under `src/app/prototype/` use `page.dev.tsx` and are stripped from production builds by `next.config.ts`. `scripts/verify-export.mjs` fails the build if prototype paths, fictional IDs, or demo data leak into `out/`.
4. **Feature flags are default-off in production:** `NEXT_PUBLIC_REGISTRATION_ENABLED`, `NEXT_PUBLIC_STUDENTS_ENABLED`, and `NEXT_PUBLIC_CLASSES_ENABLED` must stay `false`/unset in production until staging approval. CI sets them to `"true"` with **synthetic** Supabase URL/key and intercepts all requests in Playwright.
5. **No floating-point money, ever:** Store and compute INR exclusively as integer paise (`bigint`/`integer` in SQL, integer `number`/`bigint` in TS) with deterministic half-up rounding (`fee_private.round_half_up_div`, `roundHalfUpDiv` in `src/lib/fee-math.ts`).
6. **Lock ordering & post-wait expiry check (`96db9ef`):** Always follow `fee_private.lock_student_write` (`institute_subscriptions FOR UPDATE` then active membership `FOR SHARE NOWAIT`, raising `55P03` on concurrent membership change) → `students FOR UPDATE` → `institute_billing_settings FOR SHARE` → `fee_charges FOR UPDATE ORDER BY id ASC` → `payments FOR UPDATE ORDER BY id ASC` → private numbering tables (`student_numbers`, `receipt_numbers`, `refund_numbers`). Re-check `expires_at <= clock_timestamp()` and derive `v_today`/`v_fy` **after** lock waits.
7. **Transaction-event reporting (`000800` `96db9ef` & `000900`):** Event gross = all receipts by `paid_on` (IST); Reversals = cancelled receipts by `(reversed_at AT TIME ZONE 'Asia/Kolkata')::date`; Refunds = refunds by `refunded_on`; Net = `event_gross - reversals - refunds`. Note: `000800` `get_financial_reconciliation` names event gross `event_gross_paise` and keeps `gross_collection_paise` as completed-only for compatibility (**never** subtract reversals from completed-only gross); `000900` `get_collection_report` calls event gross `gross_collection_paise`.
8. **Accountant confidentiality & preview hash (`96db9ef`):** Direct `SELECT` on `public.payments` omits `note` and `reversal_reason`; `payment_refunds`, `payment_refund_items`, and `payment_correction_requests` allow direct `SELECT` for Admins only. `preview_hash` binds balances + `include_future`; idempotency keys are strictly actor-bound (`42501` on cross-actor replay).
9. **Zero persistent PDFs:** Do not store generated receipt PDFs/images/base64 blobs in PostgreSQL or Supabase Storage. Render on demand in the browser from immutable `receipt_snapshots`.
10. **Hosted staging status (owner-reported, NOT repo-verified):** Staging is at `00400` on PostgreSQL `17.12` with an encrypted `public` + `fee_private` dump, a passed local application restore rehearsal, and a separate institute logo backup. **Complete Auth, Storage, grants, and hosted disaster recovery remain unverified, and NO further hosted migrations are authorized.**
11. **Windows PowerShell 5.1 specifics:** Do not use `&&`/`||` chaining or POSIX flags (`head -n`, `rm -rf`). Use `;` and PowerShell cmdlets. Keep `supabase/tests/*.sh` files strictly **LF** line endings. When using `.NET` `[IO.File]` methods, pass full absolute paths.
12. **Stale documentation fixed:** The duplicated `00600` bullet block in `docs/database.md` (`00700` section) and stale `(draft)` headings in `docs/student-rpc.md` and `CHANGELOG.md` are fixed on `main` (PR #21). Reconcile `supabase/verification/README.md` for financial migrations separately when staging verification expands beyond `00600`.

---

## 5. Exact Validation Commands

Run from the root of the active worktree:

```sh
# Frontend & static export checks
npm run format:check
npm run typecheck
npm run lint
npm test
npm run build
npm run verify:export

# Playwright E2E against ./out (requires synthetic env vars matching .github/workflows/validate.yml)
npm run test:e2e -- --project="chromium-*"
npm run test:e2e -- --project="webkit-*"

# Development prototype checks (only while npm run dev runs on 127.0.0.1:4312)
node scripts/check-prototypes.mjs
node scripts/check-fees.mjs

# Database suite (requires PostgreSQL 17/18 server tools, run as non-root Linux/Docker user)
export PATH="$(pg_config --bindir):$PATH"
bash supabase/tests/run.sh
```

CI (`.github/workflows/validate.yml`) runs automatically on every PR and push to `main`:

- `prototype` (Chromium + format/typecheck/lint/unit/build/verify:export/E2E)
- `webkit` (WebKit + build/verify:export/E2E)
- `database` (host PostgreSQL 18 + isolated `postgres:17-bookworm` container with `--network none`)

Cloudflare Pages preview is a separate external check.

---

## 6. Exact Next Tasks (In Priority Order)

1. **Hosted staging remains separate.** Compare the hosted migration ledger with the repository, verify recovery of Auth, Storage, grants and app data, then test PKCE recovery, expired links, two-device logout and logo failure handling. Obtain explicit approval before any hosted migration or activation.

2. **Phase 06C — Real Financial Frontend Integration**
   - **Phase 06C.1A (PR #23, `feat/fee-integration-foundation` — disabled merge):** Read-only financial foundation behind default-disabled `NEXT_PUBLIC_FEES_ENABLED` (unset in Cloudflare Pages `production` and `preview`; `src/lib/money.ts`, `src/lib/fees-api.ts`, `src/components/account/fees-integration.tsx`).
     - **H1 (unresolved backend dependency; human backend engineer owns implementation):** Admin-only `fee_rules.note` policy is **already approved**, but `fee_rules.note` remains readable by Accountants via direct PostgREST `SELECT` under `000700` RLS until the backend migration lands. UI hiding is defense in depth only.
     - **H2 & parallel precedence (PR #24, disabled merge):** Shared `callFeeRpc` preserves top-level PostgREST HTTP `status`; `fetchFeesFoundation` prioritizes `auth_invalid > permission_denied > other`; `FeesFoundation` runs bounded one-time revalidation via ref.
     - **M2/M3 residuals:** `get_fee_configuration` returns only the single latest saved `late_fee_policy` (hiding an earlier active policy if the latest is future-dated) with no server-computed effective fee resolution (**M2**); semantic checks like `plan_usage` `status='active'` with past `expires`, `fee_categories.code` regex/length, and `archived_at` vs `created_at` ordering remain server-authoritative (**M3**).
     - **M4 client safeguards (PR #24 merged `5efc770`, PR #25 merged `3064697`, PR #26 merged `2d8fa89`, PR #28 Step A2.4/A2.4.1 draft pending independent acceptance):** `FinancialIntentManager` (`src/lib/request-keys.ts`) uses a single `WeakMap<StorageLike, TabCoordinator>` (strongly tracked only while stateful/unusable/corrupted), full-identity settlement tombstones (`A24-H01`), pure `planBucketReconciliation()` + atomic `applyReconciliationPlan()` (`A24-M01`), fail-closed ambiguous same-slot conflict handling (`A24-M02`), conservative recovery of unowned `in_flight` states, strict HTTP `404` write classification, and 3-state session eligibility (`inactive | suspended | active`). `fetchFeesFoundation()` preserves `FeeError.authConflict` to withhold config on conflicting gateway/auth errors without false logouts. Controlled operation-specific adapter development is **CONDITIONALLY APPROVED**, while real authenticated financial writes and hosted activation remain **NOT APPROVED**. Windows authentication timing failure remains unresolved. Linux Chromium and WebKit CI passed. Root cause and baseline reproducibility require separate verification. **Client vs backend boundary:** `sessionStorage` survives same-tab reloads only and cannot independently authenticate arbitrary data after loss of trusted tab memory; **H1**, authoritative request-key outcome lookup, lost-key reconciliation, cross-device duplicate-payment prevention, live PG commit-loss verification, and hosted DB/Auth/Storage/DR verification remain unresolved backend/ops dependencies.
     - **L2:** Target display-name lookup is deferred to Phase 06C.1C.
   - **Remaining Phase 06C work:** Fee structure & rules writes (06C.1B), target display labels (06C.1C), billing settings, late-fee policy (default OFF), concessions & waivers, monthly generation, mobile-first fee collection, client-side on-demand PDF receipts (A4, A4-dual, A5 default, 80mm thermal) from immutable `receipt_snapshots`, dashboard/reports/pending fees, and manual WhatsApp reminder/share previews.
3. **Staging E2E & Private Beta Readiness** — Full migration ledger check (`000100` → `000900`), encrypted off-site backups covering `fee_private`, custom SMTP with SPF/DKIM/DMARC, real two-institute staging verification for Admin & Accountant, gradual flag rollout.

---

## 7. Quick Reference to Documentation

- [`AGENTS.md`](../AGENTS.md) — Permanent engineering rules
- [`PROJECT_STATUS.md`](../PROJECT_STATUS.md) — Current phase & PR tracker
- [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) — Tech stack, folder tree, runtime boundaries
- [`docs/DEVELOPMENT_ROADMAP.md`](DEVELOPMENT_ROADMAP.md) — PR dependency graph & future phases
- [`docs/FEATURE_STATUS.md`](FEATURE_STATUS.md) — Feature-by-feature status matrix
- [`docs/BUSINESS_RULES.md`](BUSINESS_RULES.md) — Non-negotiable financial & operational rules
- [`docs/SECURITY_AND_PERMISSIONS.md`](SECURITY_AND_PERMISSIONS.md) — RLS, RBAC, PKCE, privacy
- [`docs/BACKUP_AND_RECOVERY.md`](BACKUP_AND_RECOVERY.md) — Backup limits & recovery runbook
- [`docs/DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) — Env vars, flags, migrations, Cloudflare Pages
- [`docs/DEVELOPER_ONBOARDING.md`](DEVELOPER_ONBOARDING.md) — Local setup, tests, CI, conventions
- RPC contracts: [`docs/database.md`](database.md), [`docs/onboarding.md`](onboarding.md), [`docs/student-rpc.md`](student-rpc.md), [`docs/fee-rpc.md`](fee-rpc.md), [settings](account-settings.md), [payments](payment-rpc.md), [reports](financial-reports-rpc.md).
