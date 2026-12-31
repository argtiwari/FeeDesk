# MyFeeDesk — Deployment Guide (Staging vs Production)

> **CRITICAL:** No production deployment, hosted migration, or live email delivery is authorized without explicit owner approval. Never commit secrets or `.env.local`.

---

## 1. Environment Variables & Feature Flags

All `NEXT_PUBLIC_*` variables are **inlined into static JavaScript at build time** and readable by any visitor. Never place private/service-role keys or database passwords in them.

| Variable                               | Format / Values                                              | Default   | Build Validation                                      | Purpose                                                                                           |
| -------------------------------------- | ------------------------------------------------------------ | --------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | `https://<20-char-ref>.supabase.co`                          | blank     | Checked in `next.config.ts` (build fails on mismatch) | Supabase project URL for `/login/`, `/register/`, `/app/`                                         |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...`                                         | blank     | Checked in `next.config.ts` (build fails on mismatch) | Public publishable key (never `service_role` / `sb_secret_`)                                      |
| `NEXT_PUBLIC_REGISTRATION_ENABLED`     | `"true"` / `"false"`                                         | `"false"` | Strict `=== "true"`                                   | Shows `/register/` UI & signup links (also requires Supabase Auth signup toggle)                  |
| `NEXT_PUBLIC_STUDENTS_ENABLED`         | `"true"` / `"false"`                                         | `"false"` | Strict `=== "true"`                                   | Enables real Students RPC workspace in `/app/` (requires `000600`)                                |
| `NEXT_PUBLIC_CLASSES_ENABLED`          | `"true"` / `"false"`                                         | `"false"` | Strict `=== "true"`                                   | Enables real Classes & Batches RPC workspace in `/app/` (requires `000500`)                       |
| `NEXT_PUBLIC_FEES_ENABLED`             | `"true"` / `"false"`                                         | `"false"` | Strict `=== "true"`                                   | Enables read-only Fees foundation tab in `/app/` (Phase 06C.1A; requires `000700` + `plan_usage`) |
| `NEXT_PUBLIC_WHATSAPP_NUMBER`          | Country code + digits (`8..15` digits, optional leading `+`) | unset     | Malformed values hide links                           | Optional public sales enquiry link on marketing homepage                                          |

> **Flag independence:** Students, Classes, and Fees flags are independent build-time switches. **Keep `NEXT_PUBLIC_REGISTRATION_ENABLED`, `NEXT_PUBLIC_STUDENTS_ENABLED`, `NEXT_PUBLIC_CLASSES_ENABLED`, and `NEXT_PUBLIC_FEES_ENABLED` unset or `false` in production** until staging verification passes and the owner approves rollout.
> **CI note:** `.github/workflows/validate.yml` builds with **synthetic** URL/key (`https://myfeedeskfixtureonly.supabase.co`, `sb_publishable_offline_test_fixture`) and all four flags set to `"true"` while Playwright intercepts every network request. A separate flag-OFF step in the `prototype` job rebuilds with `NEXT_PUBLIC_FEES_ENABLED="false"` and verifies zero financial RPC requests in Chromium (`320px` and `1440px`).
> **Activation blockers (`NEXT_PUBLIC_FEES_ENABLED`):** Keep `NEXT_PUBLIC_FEES_ENABLED` unset/false in `production` and `preview` (verified on Cloudflare Pages `myfeedesk`). **Disabled consolidation** (PR #23, PR #24 `5efc770`, PR #26 `2d8fa89`, PR #25 `3064697`) is separate from **real authenticated financial writes (NOT APPROVED)** and **hosted financial activation (NOT APPROVED)**. **H1 (unresolved; human backend engineer):** Admin-only `fee_rules.note` policy is already approved, but direct Accountant `SELECT` remains open under `000700`. **H2 + M4 client safeguards (PR #24 + PR #25 + draft PR #28 Step A2.4/A2.4.1):** Controlled operation-specific adapter development is **CONDITIONALLY APPROVED**; `FinancialIntentManager` remains unwired pending focused independent acceptance of **PR #28**. **Client vs backend boundary:** Client `sessionStorage` provides same-tab reload recovery only and cannot authenticate arbitrary storage after loss of trusted memory. **Backend/ops blockers:** authoritative request-key outcome lookup, lost-key reconciliation, cross-device duplicate-payment prevention, live PG commit-loss verification, and hosted DB/Auth/Storage/DR verification remain unresolved. **M2/M3 residuals:** single latest `late_fee_policy` returned and server-authoritative semantic checks remain unchanged.

---

## 2. Supabase Migration Ordering

Always apply migrations in strict timestamp order on a **separate staging project first**:

| #   | Migration File                                  | Source     | Status on `main` | Preflight Script      | Notes                                                       |
| --- | ----------------------------------------------- | ---------- | ---------------- | --------------------- | ----------------------------------------------------------- |
| 1   | `20261224000100_foundation.sql`                 | PR #5      | **Merged**       | —                     | Core tables, RLS, plans (**49 / 250 / 750**), limits        |
| 2   | `20261224000200_admissions_and_terms.sql`       | PR #5      | **Merged**       | —                     | Counters, composite student keys, terms, expiry             |
| 3   | `20261224000300_onboarding.sql`                 | PR #8      | **Merged**       | —                     | Applications, trigger, `approve_application`                |
| 4   | `20261224000400_account_settings.sql`           | **PR #10** | **Merged**       | `ledger.sql` (PR #10) | Owner-reported applied on staging                           |
| 5   | `20261226000500_classes_batches_foundation.sql` | PR #13     | **Merged**       | `preflight_05b1.sql`  | Sessions, classes, batches, General class backfill          |
| 6   | `20261228000600_student_lifecycle.sql`          | PR #15     | **Merged**       | `preflight_04b1.sql`  | RPC-only student writes, enrollment events, idempotency     |
| 7   | `20261229000700_fee_generation_foundation.sql`  | PR #18     | **Merged**       | `preflight_06b1.sql`  | Fee schema, rules, waivers, late fees, generation           |
| 8   | `20261230000800_payment_ledger.sql`             | **PR #19** | **Merged**       | `preflight_06b2.sql`  | Payments, splits, `RCP-YYYY-YY-00001`, snapshots, refunds   |
| 9   | `20261231000900_financial_reports.sql`          | **PR #20** | **Merged**       | `preflight_06b3.sql`  | Read-only dashboard, reports, pending directory, statements |

### Safe Hosted Migration Procedure (When Approved)

```sh
npx supabase@2 login
npx supabase@2 projects list
npx supabase@2 link --project-ref <VERIFIED_STAGING_REF>
npx supabase@2 migration list --linked
npx supabase@2 db push --linked --dry-run
```

1. **STOP** if migration history differs unexpectedly, if `000400` is missing/out-of-sync, or if the project contains unbacked data.
2. Take a fresh encrypted backup including `fee_private` (see [`docs/BACKUP_AND_RECOVERY.md`](BACKUP_AND_RECOVERY.md)).
3. Run the corresponding read-only `preflight_*.sql` script(s) in the SQL Editor and review every row with the owner.
4. Confirm `fee_private` is **excluded** from Data API exposed schemas.
5. Only after explicit approval run `npx supabase@2 db push --linked`, then re-run `npx supabase@2 migration list --linked`.
6. **Edge Function (PR #10 only):** `supabase/functions/institute-logo/index.ts` deploys separately; requires private Storage bucket creation and `supabase/config.toml` JWT setting (`verify_jwt = false` with caller JWT verified via PostgREST `logo_admin_id`).

---

## 3. Cloudflare Pages Hosting (Frontend)

- **Project name:** `myfeedesk` (keep existing repository `argtiwari/FeeDesk` and Pages project name).
- **Canonical URL:** `https://myfeedesk.pages.dev/`
- **Runtime:** Node.js 24 LTS
- **Build command:** `npm run build` (static export via `output: "export"` + `trailingSlash: true`)
- **Output directory:** `out/`
- **Environment separation:** Configure Preview variables with **staging** values only; keep Production variables isolated and separate. Rebuild after any variable change.
- **No Vercel dependencies:** Do not introduce SSR, Edge middleware, API routes, or Vercel adapters.
- **CI does not deploy:** `.github/workflows/validate.yml` validates only; Cloudflare Pages runs its own preview/deploy integration.

---

## 4. Supabase Auth & Email Checklist

### Staging (Owner-Reported State + Open Gates — Separate from Repo Verification)

- **Owner-reported hosted staging state:** Migrations applied through **`00400`** (`20261224000400_account_settings.sql`) on **PostgreSQL `17.12`**; Phase 02C 4/4 checks passed + cleaned up; Phase 03A login/logout/persistence verified; Phase 03B registration + email confirmation + SQL approval verified; PR #10 `00400` + Edge Function verified; encrypted `public` + `fee_private` application backup taken with local application restore rehearsal passed; separate institute logo backup prepared.
- **Still unverified on hosted staging:** Complete Auth recovery (`auth.users`), end-to-end Storage object restore, full hosted grants/owners audit, hosted disaster recovery, plus PR #10's standard Supabase Reset Password email PKCE test (same browser, expired/reused link rejection), current-password check, two-device global sign-out, unrelated workspace isolation, and partial-failure logo audit reconciliation.
- **Authorization gate:** **No authorization exists for further hosted migrations** (`000500`–`000900`) or production deployment.
- **Default SMTP limitation:** Supabase's default sender serves project team addresses only (~2 emails/hour). Suitable for controlled staging tests only.

### Before Production Public Launch

1. Configure exact Site URL (`https://<prod-origin>`) and **exact** redirect URLs (no wildcards):
   - `https://<prod-origin>/register/`
   - `https://<prod-origin>/reset-password/`
2. Set up **custom SMTP** (e.g., Resend free tier) with verified domain, **SPF, DKIM, and DMARC**, click tracking **disabled**, and monitor bounces/rate limits.
3. Require minimum 8-character passwords, `Confirm email` ON, never auto-confirm.
4. Keep `NEXT_PUBLIC_REGISTRATION_ENABLED` and Auth signups OFF until explicit launch approval.
5. Do **not** activate any cron/scheduler for `fee_private.execute_automatic_fee_generation` until Phase 06C and explicit owner approval.

---

## 5. Rollback Strategy

- **Frontend issue:** Revert the Cloudflare Pages deployment or disable the relevant `NEXT_PUBLIC_*` flag and rebuild. Static HTML carries no user data.
- **Edge Function / Auth signup issue:** Immediately disable Auth new signups (for registration issues) or revert the web build; inspect function logs and reconcile any partial logo/audit writes.
- **Database issue:** Preserve all data, never reset, never edit applied migrations, and apply a tested **forward corrective migration** (or restore snapshot into an **isolated** project if catastrophic).
