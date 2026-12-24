# MyFeeDesk

Student fee management for Indian education and training institutes. The public homepage introduces the product and planned launch prices. The interactive demo uses a fictional academy. Use only fictional inputs. Student previews, reminders and simulated receipts never create or send records. Search terms and filters appear in the URL for back navigation. It needs no accounts, secrets or services.

## Local development

Use Node.js 24 LTS and npm. Read [AGENTS.md](AGENTS.md) before each development task.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). No environment file is required. Anything prefixed with `NEXT_PUBLIC_` can be read by visitors.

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
- `/login/`, `/register/` and `/dashboard/` are reserved for future work. They have no current pages or links.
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
