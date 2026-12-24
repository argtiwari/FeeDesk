# Project status

## Phase 01A — Foundation

- [x] Inspect the README-only baseline and establish permanent engineering rules.
- [x] Configure Next.js static export, strict TypeScript, Tailwind and shadcn/ui.
- [x] Add design tokens, a responsive shell and a temporary foundation preview.
- [x] Configure ESLint, Prettier, Vitest, Playwright and pull request validation.
- [x] Document setup and environment boundaries.
- [x] Build the production export and test its pages at 320, 390, 768 and 1440 pixels.

- [x] Merge PR #1 and verify main.

## Phase 01B — Interactive prototype

- [x] Replace the temporary overview with a mobile-first dashboard and navigation.
- [x] Connect student, payment and overdue views to one fictional dataset.
- [x] Add simulated review, receipt and reminder previews and read-only secondary modules.
- [x] Expand automated coverage to eight routes and seven viewport widths.

- [x] Harden search, payment editing, filtered balances and mobile edge cases on PR #2.
- [x] Merge PR #2 into main.

## Phase 01D.1 — MyFeeDesk marketing and brand

- [x] Add the folded M identity, locally hosted fonts, icons and social preview.
- [x] Publishable static homepage with register comparison, real product previews, demo and planned features, launch pricing and FAQs.
- [x] Separate demo layout under `/demo/`, legacy bookmark forwarding and return navigation.
- [x] Add canonical metadata, sitemap, robots directives and an automated static export check.
- [x] Extend browser coverage for responsive marketing, keyboard navigation and demo entry and exit.
- [x] Merge PR #3 and verify the post-merge workflow and automatic Pages check.

## Phase 01D.2 — Interactive marketing

- [x] Add a separate in-memory register simulation, review, receipt and reset on the homepage.
- [x] Add billing controls and calculator using the central pricing configuration.
- [x] Support optional WhatsApp click-to-chat links. Leave them hidden by default.
- [x] Extend unit and responsive browser coverage. Keep the approved demo independent and the site English-only.

## Pending

- [ ] Review Phase 01D.2 and await approval before merging.

Authentication, database integration, payment processing, subscription checkout and Phase 02 remain outside this phase. Language switching is postponed indefinitely.
