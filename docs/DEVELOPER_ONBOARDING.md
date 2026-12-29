# MyFeeDesk — Developer Onboarding & Testing Guide

> **Prerequisites:** Node.js 24 LTS, npm, Git. Optional for database suite: PostgreSQL 17/18 server tools (Linux/WSL) or Docker.

---

## 1. Initial Setup (No Credentials Needed)

```sh
git clone https://github.com/argtiwari/FeeDesk.git
cd FeeDesk
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000):

- `/` — Public marketing homepage + interactive sample register & pricing calculator.
- `/demo/` — Fictional academy dashboard + 7 modules (noindex).
- `/prototype/students/`, `/prototype/classes/`, `/prototype/fees/`, `/prototype/collect/`, `/prototype/pending/`, `/prototype/receipts/` — **Development-only** prototypes (`*.dev.tsx`, completely excluded from production builds).

No `.env.local` file is required for marketing, demo, or prototype development.

---

## 2. Optional Local Auth Setup (Staging Only)

Copy `.env.example` to untracked `.env.local` and supply **staging** values only (never production credentials, never `service_role`):

```env
NEXT_PUBLIC_SUPABASE_URL=https://<staging-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
NEXT_PUBLIC_REGISTRATION_ENABLED=false
NEXT_PUBLIC_STUDENTS_ENABLED=false
NEXT_PUBLIC_CLASSES_ENABLED=false
```

Restart `npm run dev` (or rebuild `out/`) after changing any `NEXT_PUBLIC_*` variable.

---

## 3. Complete Validation Commands

### Frontend Quality, Unit Tests & Static Export

```sh
npm run format:check      # Check Prettier formatting (run `npm run format` to fix)
npm run typecheck         # next typegen && tsc --noEmit
npm run lint              # eslint .
npm test                  # vitest run
npm run build             # Static export into ./out (strips *.dev.tsx)
npm run verify:export     # Checks SEO metadata, noindex, empty /app shell, zero prototype leaks
```

### Playwright E2E Suite (Production Export `./out`)

Install browsers once:

```sh
npx playwright install --with-deps chromium webkit
```

Run tests against `./out` (Playwright starts `serve out` on `127.0.0.1:4173` automatically across 7 viewports: `320, 360, 390, 430, 768, 1024, 1440px`):

```sh
npm run test:e2e
# Or single browser:
npm run test:e2e -- --project="chromium-*"
npm run test:e2e -- --project="webkit-*"
```

To test simulated Auth, Students, and Classes flows, build with the **synthetic** variables from `.github/workflows/validate.yml` (`NEXT_PUBLIC_SUPABASE_URL=https://myfeedeskfixtureonly.supabase.co`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_offline_test_fixture`, and the three flags set to `"true"`). Playwright intercepts all Supabase requests — zero real credentials required.

### Development Prototype Verification Scripts

Start the dev server in terminal 1:

```sh
npm run dev -- --hostname 127.0.0.1 --port 4312
```

Run checks in terminal 2 (requires Playwright Chromium):

```sh
node scripts/check-prototypes.mjs   # /prototype/students/ and /prototype/classes/
node scripts/check-fees.mjs         # /prototype/fees/, collect/, pending/, receipts/ (Dec 2026 clock)
```

### Disposable PostgreSQL Database Suite

Requires PostgreSQL 17/18 server & client tools as a **non-root** user (never runs against a linked/hosted database):

```sh
export PATH="$(pg_config --bindir):$PATH"
bash supabase/tests/run.sh
```

Or via Docker (`postgres:17-bookworm`, offline):

```sh
docker run --rm --network none --user postgres \
  --mount type=bind,source="$PWD/supabase",target=/suite,readonly \
  postgres:17-bookworm bash /suite/tests/run.sh
```

`run.sh` creates a fresh socket-only temporary cluster in `/tmp/fee-test.*`, sets `TZ=Asia/Kolkata`, applies all migrations with populated upgrade & forced rollback rehearsals (`upgrade.sh`, `upgrade_04b1.sh`, `upgrade_06b1.sh`, plus `06b2`/`06b3` on PRs #19/#20), executes all SQL suites, runs all serialized concurrency races, and tears down the cluster cleanly.

---

## 4. CI Pipeline Overview (`.github/workflows/validate.yml`)

Triggered on every pull request and push to `main`:

| Job                | Runner / Tools                                                                 | Checks Executed                                                                                          |
| ------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `prototype`        | `ubuntu-latest`, Node 24, Chromium                                             | `npm ci`, `format:check`, `typecheck`, `lint`, `test`, `build`, `verify:export`, Playwright `chromium-*` |
| `webkit`           | `ubuntu-latest`, Node 24, WebKit                                               | `npm ci`, `build`, `verify:export`, Playwright `webkit-*`                                                |
| `database`         | `ubuntu-latest`, host PG 18 + Docker `postgres:17-bookworm` (`--network none`) | `bash supabase/tests/run.sh` on both PostgreSQL majors                                                   |
| `Cloudflare Pages` | External Cloudflare integration                                                | Preview build of static `out/`                                                                           |

---

## 5. Branch, Worktree & PR Workflow

1. **Always use an isolated branch/worktree** from latest `origin/main`:
   ```sh
   git fetch origin --prune
   git worktree add -b feat/<short-name> ../MyFeeDesk-<short-name> origin/main
   ```
2. Check existing PRs before editing shared files (`AGENTS.md`, `PROJECT_STATUS.md`, `supabase/tests/run.sh`, migrations).
3. Stage **only intentional changes** — never commit `.env.local`, screenshots, PDFs, temp scripts, or unrelated working-tree modifications.
4. Keep commits focused with conventional prefixes (`feat:`, `fix(db):`, `test(db):`, `docs:`).
5. Open a **draft PR** for review. **Never force-push, merge into `main`, or deploy without owner approval.**
6. Update `PROJECT_STATUS.md`, `CHANGELOG.md`, and affected `docs/*.md` files before closing each phase.

---

## 6. Windows / PowerShell 5.1 Tips

- PowerShell 5.1 does **not** support `&&` / `||` chaining or POSIX tools (`head -n`, `rm -rf`, `grep`). Use `;` and PowerShell cmdlets (`Select-String`, `Get-ChildItem`, `Remove-Item`).
- Keep `supabase/tests/*.sh` files strictly **LF** line endings (CRLF breaks `bash` in Linux CI).
- Pass **full absolute paths** to `.NET` `[IO.File]` APIs (`Set-Location` does not change `.NET`'s process cwd).
- On transient `api.github.com` TLS handshake timeouts with `gh`, retry the command or inspect local Git refs directly.
- Set `CHROMIUM_PATH` if reusing a system Chromium binary for Playwright.
