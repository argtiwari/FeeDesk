# FeeDesk

Student fee management for Indian education and training institutes. Phase 01A contains a static interface preview with an overview and release notes. It needs no accounts, secrets or services.

## Local development

Use Node.js 24 LTS and npm. Read [AGENTS.md](AGENTS.md) before each development task.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). No environment file is required. The commented names in `.env.example` are reserved for future configuration. Anything prefixed with NEXT_PUBLIC_ can be read by visitors.

## Validation

```sh
npm run format:check
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:e2e
```

Use `npm run format` to apply Prettier. Playwright starts a static server on port 4173 for the last build. To use an existing Chromium installation, skip the browser install and set CHROMIUM_PATH to its executable. For manual review run `npx serve out`. GitHub Actions runs validation on pull requests and pushes to main.

## Structure and design decisions

- `src/app` holds App Router pages, layout and Tailwind v4 theme tokens. Inter is bundled locally so builds need no font service.
- `src/components` contains shared navigation. Only the interactive shell requires a client boundary. Pages stay statically rendered.
- `src/components/ui` holds locally owned shadcn/ui components configured by components.json. The Button uses Radix Slot for links.
- `src/lib` contains shared helpers and adjacent Vitest tests.
- `public` contains the campus illustration. `tests` exercises the exported site in Chromium.
- `.github/workflows` contains validation only.

## Hosting

Cloudflare Pages can serve the output of `npm run build` from `out/` using Node 24. Directory routes support direct reloads. Keep server-only Next.js features out of the static frontend. Future trusted operations belong in Supabase database or Edge Functions, with institute membership and permissions enforced in the database. No deployment is configured.

See [project status](PROJECT_STATUS.md) and [changelog](CHANGELOG.md).
