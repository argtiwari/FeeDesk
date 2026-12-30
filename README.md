# MyFeeDesk

Student fee management for Indian education and training institutes. The public homepage introduces the product and planned launch prices. The interactive demo uses a fictional academy. Use only fictional inputs. Student previews, reminders and simulated receipts never create or send records. Search terms and filters appear in the URL for back navigation. It needs no accounts, secrets or services.

## Local development

Use Node.js 24 LTS and npm. Read [AGENTS.md](AGENTS.md) before each development task.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). No environment file is required. Anything prefixed with `NEXT_PUBLIC_` can be read by visitors.

## Account security and settings

See the [staging and private Storage guide](docs/account-settings.md) before enabling password recovery or testing settings. The website remains a static export. The separate Supabase Edge Function validates private logo changes.

## Staff sign-in

The optional routes are `/login/` and `/app/`. With both variables absent the homepage stays unchanged, login is disabled and the demo remains available. A configured build adds Sign in to the website menu.

1. Choose the intended Supabase project. Copy the Project URL from Connect and the publishable key from Settings → API Keys. Use the standard `https://<project-ref>.supabase.co` address and matching `sb_publishable_` key. Never use an elevated key or database password.
2. For local testing put `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in an untracked `.env.local` and restart the dev server. For Cloudflare Pages choose Workers & Pages → myfeedesk → Settings → Variables and Secrets. Set these two text variables for Preview using **staging** values. Use a separate Production pair only after approval. Rebuild the intended environment for changes to take effect. Keep preview credentials out of production and vice versa.
3. Use an existing confirmed email/password account with a matching profile and active institute membership. Confirm Email sign-in is enabled. For optional registration follow the [onboarding guide](docs/onboarding.md). Check `/app/` while signed out, sign in at `/login/`, reload and sign out via the account menu. Use a separate account without access to check the generic unavailable screen.

Static HTML is public and contains no workspace data. Supabase Auth verifies the session before the app reads active memberships for the verified UUID. Database RLS authorizes each query. Navigation uses the returned role. Multiple authorized institutes are selectable in the account menu. Supabase JS manages browser session persistence and refresh. Session tokens are accessible to JavaScript on the same origin, so keep third-party scripts off these pages. Signing out ends the current browser session and discards workspace state. Membership changes are rechecked after reload, tab return and token refresh.

For simulated browser tests set the synthetic values from `.github/workflows/validate.yml` in the same shell for the build and Playwright. Run `npm run build`, `npm run verify:export` and `npm run test:e2e -- tests/auth.spec.ts`. These tests intercept Supabase calls and never need real credentials. Without variables the same test file checks disabled login and demo access.

## Homepage interactions

Select a student in the sample register to try a payment. Review the amount and method before confirming. The receipt and totals use only the in-memory sample ledger. Reset demo or reload the page to restore the starting balances. The simulation is independent of `/demo/`.

Pricing describes planned launch options. The billing switches on the cards and calculator stay in sync. Estimates divide the monthly or yearly price by one or twelve months respectively. Per-day estimates use 30-day months. The calculator rounds the final result to the nearest paise. The slider reaches the first custom-plan count. Enter larger counts in the numeric field. Custom plans have no quoted price.

## Optional WhatsApp enquiries

Set `NEXT_PUBLIC_WHATSAPP_NUMBER` in the build environment or an untracked `.env.local` file to the public business contact with country code. Use 8–15 digits, no leading zero or separators. A leading plus is accepted. Rebuild after changes. Leave the variable unset to hide the links. Malformed values also hide them.

The general link, plan links and calculator enquiry open WhatsApp with a draft. The calculator includes the selected plan and student count. Visitors choose whether to send. No payment details are included. Test both modes by building and running Playwright with the same variable exported in the shell for each run. Browser tests inspect the links without opening them.

## Validation

```sh
npm run format:check
npm run typecheck
npm run lint
npm test
npm run build
npm run verify:export
npx playwright install --with-deps chromium webkit
npm run test:e2e
```

Use `npm run format` to apply Prettier. Playwright starts a static server on port 4173 for the last build. To use an existing Chromium installation, set CHROMIUM_PATH to its executable and run `npm run test:e2e -- --project="chromium-*"` to skip WebKit. For manual review run `npx serve out`. GitHub Actions runs validation on pull requests and pushes to main.

## Structure and design decisions

- `src/app/(marketing)` renders the public homepage at `/`. The menu, register, product previews and pricing controls use client components. The FAQ uses native disclosure elements.
- `src/components/marketing` holds illustrations, navigation, previews and English copy. Keep the site English-only and update planned prices and student limits in `src/lib/pricing.ts`.
- `src/app/demo` owns the dashboard and seven modules, all marked noindex. The old module URLs (for example `/collect/?id=HFA1001`) forward via `location.replace` with the query and hash intact. Without JavaScript a link provides the base destination. The old dashboard root now serves the public site.
- `src/app/(account)` contains the noindex sign-in and workspace shells. Account components never import demo data.
- The canonical site is https://myfeedesk.pages.dev/. Only the homepage is in the sitemap. Crawlers can read demo noindex tags.
- Fonts are bundled locally. Plus Jakarta Sans is used for marketing headings, Inter for body copy and the dashboard, and Caveat for the handwritten ledger.
- `src/components` contains shared navigation. The exported shell loads the demo on the client to select the current Asia/Kolkata business day.
- `src/components/ui` holds locally owned shadcn/ui components configured by components.json. The Button uses Radix Slot for links.
- `src/lib` contains the typed demo dataset, integer paise calculations, shared helpers and adjacent Vitest tests.
- `public` contains the academy crest, folded M assets in `brand/` and WebP captures in `previews/`. Refresh the latter from the fictional dashboard, collection and pending views after visual changes. `tests` exercises the exported site in Chromium and WebKit.
- `.github/workflows` contains validation only.

## Hosting

Cloudflare Pages can serve the output of `npm run build` from `out/` using Node 24. Directory routes support direct reloads. Keep server-only Next.js features out of the static frontend. Future trusted operations belong in Supabase database or Edge Functions, with institute membership and permissions enforced in the database. The validation workflow does not deploy.

See [project status](PROJECT_STATUS.md) and [changelog](CHANGELOG.md).

## Supabase foundation

Phase 02A adds SQL migrations and disposable PostgreSQL tests under `supabase/`. The static website and demo remain independent of Supabase. With PostgreSQL 17 server tools on PATH, run `bash supabase/tests/run.sh` as a non-root user. See the [database guide](docs/database.md) for permissions, migration review, future hosted setup and recovery.
