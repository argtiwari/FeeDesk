# MyFeeDesk — System Architecture

> PRs #22 (CI), #10 (account settings), #19 (payment ledger) and #20 (reports) are integrated into `main`. Start new work from a freshly fetched `origin/main`. The financial frontend remains Phase 06C work. Keep it disabled by default.

## 1. Design Principles

- **Simple for solo maintenance:** One static frontend, one PostgreSQL database with RLS, minimal edge functions, zero microservices.
- **Free-tier friendly:** Cloudflare Pages static hosting + Supabase Free-tier compatible architecture; no Vercel dependencies or paid services without approval.
- **Database as authority:** Authorization, tenant isolation, capacity enforcement, idempotency, numbering, and financial invariants live in PostgreSQL transactions — never solely in client UI.
- **Strict environment separation:** Marketing (`/`), fictional demo (`/demo/`), dev-only prototypes (`/prototype/*`), and authenticated app (`/login/`, `/register/`, `/app/`) stay completely isolated.

---

## 2. Technology Stack (Verified from `package.json`)

| Layer         | Package / Tool                                                               | Version                                | Role                                                                     |
| ------------- | ---------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------ |
| Framework     | `next` (App Router, `output: "export"`)                                      | `^16.5.3`                              | Static HTML/JS export for Cloudflare Pages                               |
| UI Runtime    | `react`, `react-dom`                                                         | `^19.3.1`                              | Component rendering                                                      |
| Language      | `typescript` (`strict`)                                                      | `^5.9.3`                               | Type safety                                                              |
| Styling       | `tailwindcss`, `@tailwindcss/postcss`                                        | `^4.3.5`                               | Utility styling + design tokens                                          |
| UI Primitives | `@radix-ui/react-slot`, `class-variance-authority`, `clsx`, `tailwind-merge` | `^1.5.4`, `^0.7.1`, `^2.1.1`, `^3.7.3` | Locally owned shadcn/ui components                                       |
| Icons         | `lucide-react`                                                               | `^1.96.0`                              | Consistent iconography                                                   |
| Fonts (local) | `@fontsource-variable/plus-jakarta-sans`, `inter`, `caveat`                  | `^5.3.1`, `^5.3.2`, `^5.3.1`           | Bundled offline fonts (no CDN dependency)                                |
| Backend SDK   | `@supabase/supabase-js`                                                      | `^2.121.0`                             | Auth (PKCE), PostgREST RPCs & RLS reads                                  |
| Unit Tests    | `vitest`                                                                     | `^4.1.12`                              | Pure logic, pricing, fee math, API wrappers                              |
| E2E Tests     | `@playwright/test`, `serve`                                                  | `^1.66.1`, `^14.2.8`                   | Static export verification (Chromium + WebKit, 7 widths)                 |
| Quality       | `eslint`, `eslint-config-next`, `prettier`                                   | `^9.39.5`, `^16.5.3`, `^3.10.3`        | Lint & formatting                                                        |
| Database      | Supabase PostgreSQL (CI tests **PG 17 & PG 18**)                             | PG 17 target                           | RLS, triggers, `SECURITY DEFINER` RPCs                                   |
| Edge Runtime  | Supabase Edge Functions _(PR #10 only)_                                      | Deno                                   | Bounded PNG validation & private logo writes                             |
| Hosting / CI  | Cloudflare Pages + GitHub Actions                                            | Node.js 24 LTS                         | Static deployment & automated validation                                 |
| PDF Receipts  | **Planned (Phase 06C)** — client-side generation from `receipt_snapshots`    | —                                      | Zero persistent PDF storage; `AGENTS.md` mentions React PDF as an option |

---

## 3. Repository Structure (`origin/main` at `8796458`)

```text
.
├── .github/workflows/
│   └── validate.yml              # CI: prototype (Chromium), webkit, database (PG 18 & 17)
├── docs/
│   ├── database.md               # Schema, RLS, capacity, 00500/00600/00700 overview
│   ├── onboarding.md             # Phase 03B staging setup & owner approval SQL
│   ├── student-rpc.md            # Phase 04B.1/04B.2 student RPC contract
│   ├── fee-rpc.md                # Phase 06B.1 fee generation RPC contract
│   └── [handover docs added in this PR]
├── public/
│   ├── brand/                    # Exact MyFeeDesk folded M SVG, light/dark wordmarks, icons, social.png
│   └── previews/                 # WebP screenshots for marketing homepage
├── scripts/
│   ├── verify-export.mjs         # Enforces metadata, noindex, zero prototype leaks in out/
│   ├── check-prototypes.mjs      # Dev-server verification for /prototype/students & /prototype/classes
│   └── check-fees.mjs            # Dev-server verification for /prototype/fees,collect,pending,receipts
├── src/
│   ├── app/
│   │   ├── (marketing)/          # Public homepage `/` (indexable) + interactive register & calculator
│   │   ├── (account)/            # Protected noindex shells: `/login/`, `/register/`, `/app/`
│   │   │                         #   (PR #10 adds `/forgot-password/`, `/reset-password/`)
│   │   ├── demo/                 # Fictional academy demo `/demo/` + 7 modules (noindex)
│   │   ├── [legacy]/             # Redirects old root URLs (e.g. `/collect/`) -> `/demo/collect/`
│   │   ├── prototype/            # DEV-ONLY `*.dev.tsx` routes (stripped from production builds!)
│   │   │   ├── students/         # Phase 04A prototype
│   │   │   ├── classes/          # Phase 05A prototype
│   │   │   ├── fees/             # Phase 06A fee rules/concessions/late fees
│   │   │   ├── collect/          # Phase 06A fast fee collection
│   │   │   ├── pending/          # Phase 06A pending fees & statement
│   │   │   └── receipts/         # Phase 06A receipt printing & cancellations
│   │   ├── globals.css, layout.tsx, robots.ts, sitemap.ts
│   ├── components/
│   │   ├── account/              # Real Supabase Auth, workspace, students & classes integrations
│   │   ├── classes/              # Shared/prototype classes UI components
│   │   ├── fees/                 # Prototype fee collection, overview, pending, receipt print UI
│   │   ├── marketing/            # Homepage sections, pricing, register sim, navigation
│   │   ├── prototype/            # In-memory shared store for dev prototypes only
│   │   ├── students/             # Shared/prototype student directory, drawers, CSV, print UI
│   │   ├── ui/                   # Locally owned shadcn/ui primitives (Button)
│   │   └── common.tsx, dashboard.tsx, directory.tsx, shell.tsx  # Demo components
│   └── lib/
│       ├── supabase.ts           # Browser PKCE client + loadWorkspace membership reader
│       ├── registration.ts       # Phase 03B registration flag & validation
│       ├── classes-api.ts        # Real Classes & Batches RPC client (flag-gated)
│       ├── classes-types.ts      # Shared hierarchy types & validators
│       ├── student-api.ts        # Real Student Lifecycle RPC client (flag-gated)
│       ├── student-types.ts      # Shared student types & Indian mobile validators
│       ├── pricing.ts            # Single source of truth for plans, limits & calculator math
│       ├── feature-config.ts     # Deferred feature-eligibility registry (no hardcoded plans)
│       ├── fee-math.ts           # Integer-paise half-up arithmetic (prototype reference)
│       ├── fee-collection.ts     # Prototype payment allocation helpers
│       ├── fee-types.ts          # Prototype fee/payment/receipt/statement types
│       ├── demo.ts, sample-register.ts, enquiry.ts, utils.ts
│       ├── *-prototype.ts        # Fictional dev fixtures (excluded from prod export)
│       └── *.test.ts             # Co-located Vitest unit tests
├── supabase/
│   ├── migrations/
│   │   ├── 20261224000100_foundation.sql
│   │   ├── 20261224000200_admissions_and_terms.sql
│   │   ├── 20261224000300_onboarding.sql
│   │   ├── [PR #10] 20261224000400_account_settings.sql
│   │   ├── 20261226000500_classes_batches_foundation.sql
│   │   ├── 20261228000600_student_lifecycle.sql
│   │   ├── 20261229000700_fee_generation_foundation.sql
│   │   ├── [PR #19] 20261230000800_payment_ledger.sql
│   │   └── [PR #20] 20261231000900_financial_reports.sql
│   ├── tests/                    # Disposable PG cluster test runner (`run.sh`), SQL & upgrade tests
│   └── verification/             # Read-only preflights + offline staging security rehearsal
├── tests/                        # Playwright E2E specs (auth, classes, students, marketing, foundation, interactive)
├── next.config.ts                # `output: "export"`, trailingSlash, `*.dev.tsx` exclusion, env guard
├── playwright.config.ts          # Chromium & WebKit × 7 widths (320..1440px)
├── vitest.config.mts
├── tsconfig.json
└── .env.example
```

---

## 4. High-Level Runtime Architecture

```mermaid
flowchart LR
  Browser["Browser (Static Next.js Export on Cloudflare Pages)"]
  Marketing["/ (Marketing) & /demo/ (Fictional)"]
  App["/login/, /register/, /app/ (PKCE Session)"]
  Auth["Supabase Auth (Email/Password, PKCE)"]
  PostgREST["Supabase Data API (PostgREST)"]
  PG["PostgreSQL (RLS + SECURITY DEFINER RPCs)"]
  Priv["fee_private Schema (Not Exposed to Data API)"]
  Edge["Edge Function: institute-logo (PR #10)"]
  Storage["Private Storage Bucket: institute logos (PR #10)"]

  Browser --> Marketing
  Browser --> App
  App -->|"Auth & token refresh"| Auth
  App -->|"Bearer JWT + named RPC args"| PostgREST
  PostgREST --> PG
  PG --> Priv
  App -->|"Bearer JWT (PNG upload/delete)"| Edge
  Edge -->|"Verify admin via PostgREST"| PostgREST
  Edge --> Storage
```

### Static Export Isolation Boundary

- `next.config.ts` compiles `*.dev.tsx` only when `NODE_ENV === "development"`. Production static builds (`out/`) contain **zero** prototype routes or fixtures.
- `scripts/verify-export.mjs` verifies:
  - Canonical homepage URL (`https://myfeedesk.pages.dev/`), OpenGraph image, `robots.txt`, and `sitemap.xml` (only `/` indexed).
  - `noindex, nofollow` on `/demo/`, `/login/`, `/register/`, `/app/`, and legacy redirect pages.
  - Zero workspace data inside static `/app/index.html`.
  - Zero prototype paths or fictional markers anywhere in `out/`.

---

## 5. Multi-Tenant Data & Financial Architecture

### Schema Separation

- **`public` schema (exposed via Data API, RLS mandatory):**
  - Core tenancy (`000100`–`000300`): `institute_applications`, `profiles`, `institutes`, `institute_memberships`, `subscription_plans`, `institute_subscriptions`, `audit_logs`.
  - Hierarchy & students (`000500`–`000600`): `academic_sessions`, `classes`, `batches`, `students`, `student_enrollment_events`.
  - Fee generation (`000700`): `fee_categories`, `institute_billing_settings`, `late_fee_policies`, `fee_rules`, `student_concessions`, `fee_generation_runs`, `fee_charges`, `fee_waivers`, `late_fee_waivers`, `financial_audit_logs`.
  - Payment ledger _(PR #19 `000800`)_: `institute_receipt_profiles`, `payments`, `payment_splits`, `payment_allocations`, `receipt_snapshots`, `student_credit_ledger`, `payment_refunds`, `payment_refund_items`, `payment_correction_requests`.
  - Financial reports _(PR #20 `000900`)_: Read-only `STABLE` RPCs + targeted reporting indexes (no new tables).
- **`fee_private` schema (never exposed to Data API):**
  - Membership/term helpers, `lock_tenant_write`, rounding & date helpers, `student_numbers`, `idempotency_requests`, `financial_idempotency_requests`, and _(PR #19)_ `receipt_numbers`, `refund_numbers`.

### Concurrency & Lock Ordering

All mutating RPCs acquire row locks in a single global order at `READ COMMITTED` to prevent deadlocks and race conditions:

1. `fee_private.lock_student_write(institute_id, admin_only)` _(PR #19 `96db9ef`)_ → locks `institute_subscriptions FOR UPDATE`, then active membership `FOR SHARE NOWAIT` (`55P03` on concurrent membership change).
2. `public.students FOR UPDATE`
3. `public.institute_billing_settings FOR SHARE`
4. `public.fee_charges FOR UPDATE ORDER BY id ASC`
5. `public.payments FOR UPDATE ORDER BY id ASC`
6. `fee_private.student_numbers` / `receipt_numbers` / `refund_numbers FOR UPDATE`

Collection, refund, and reversal RPCs re-check `expires_at <= clock_timestamp()` (`42501`) and derive event date/FY **after** lock waits. Correction decisions lock the pending request after membership.

### Zero Persistent Receipt PDFs

PostgreSQL stores **structured financial records + immutable `receipt_snapshots` JSONB** (`template_version = 1`, `currency = 'INR'`) — zero `bytea`, zero base64 PDFs, and zero Storage objects for receipts. Browsers render A4, A4-dual, A5 (default), and 80mm thermal copies on demand.

### Student Photo Decision

**Student photo storage is out of scope for MVP.** On-screen UI displays initials; printable A4 admission forms draw an empty physical passport-photo box. Institute branding logos (PR #10) remain independent and stored in a private bucket behind the `institute-logo` Edge Function.
