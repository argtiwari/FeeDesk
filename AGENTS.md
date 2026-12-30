# MyFeeDesk engineering instructions

Read this file before every development task. Follow the current phase in PROJECT_STATUS.md and only implement work explicitly authorized by the user.

We are building MyFeeDesk, a professional multi-tenant
Student Fee Management SaaS for Indian schools, coaching
centers, sports academies and training institutes.

Anurag is the founder and final decision maker. Antigravity implements approved changes. Codex independently reviews diffs, financial correctness and CI. The human backend collaborator (6+ years of experience) advises on schema design, transactions and migration ordering. Fetch current heads, coordinate file ownership and preserve every contributor's local and remote work. Use isolated worktrees for integration checks.
The application must remain simple, reliable, maintainable
and affordable.

## Brand and current scope

- Use MyFeeDesk in customer-facing material. Keep the existing repository and Pages project names.
- Use the folded blue M from `public/brand` on the site, demo and future receipts. The light and dark wordmarks are named for their background.
- Keep the public homepage at `/` and the fictional, non-indexed demo under `/demo/`. Keep their layouts separate. Preserve query strings and student selection when changing navigation.
- Marketing uses Plus Jakarta Sans headings, Inter body text, midnight navy (#060B26), electric blue (#155EEF) and periwinkle (#91AAFF). Preserve the approved dashboard design below.
- Current scope is a static marketing site and interactive demo. Present launch prices and future features as planned. No real payment records, authentication, subscriptions, database connections or message sending are enabled.
- Keep plan details in `src/lib/pricing.ts`. Keep copy separate from calculations for future translation.
- The technology, security and financial rules below also cover future backend work. They do not authorize implementing later phases.

## PRODUCT OBJECTIVES

- Simple enough for non-technical accountants.
- Mobile-first responsive experience.
- Strict institute-level data isolation.
- Accurate financial calculations.
- Prevent duplicate financial transactions.
- Free-tier friendly infrastructure.
- Easy maintenance by a small team.
- Avoid unnecessary engineering complexity.

## TECHNOLOGY STACK

- Next.js App Router
- TypeScript with strict mode
- Tailwind CSS
- Shadcn/UI
- Lucide React
- Supabase PostgreSQL
- Supabase Authentication
- PostgreSQL Row Level Security
- Cloudflare Pages
- GitHub
- React PDF for receipts
- Vitest for unit tests
- Playwright for critical end-to-end tests

Use mutually compatible stable dependency versions.

The frontend must support Next.js static export for
Cloudflare Pages.

Use Supabase database functions and Edge Functions
where trusted backend operations are necessary.

Do not introduce Vercel-specific dependencies.
Do not introduce paid services without approval.

## MVP USER ROLES

1. Institute Admin
2. Accountant

Institute onboarding will initially be managed manually
by the platform owner.

## MVP MODULES

1. Dashboard
2. Student Management
3. Classes and Fee Structures
4. Fee Collection
5. Pending Fees and Defaulters
6. Reports
7. Institute Settings

## FINANCIAL REQUIREMENTS

- Automatic monthly invoice generation.
- Admission fees and optional additional charges.
- Individual student discounts.
- Partial payments.
- Multiple-month payments.
- Cash, UPI and Bank payment records.
- Instant PDF receipts.
- Receipt reprinting.
- Manual WhatsApp fee reminders.
- Financial reports and CSV exports.
- Admin-authorized payment reversals.

## NON-NEGOTIABLE FINANCIAL RULES

- Store INR monetary values as integer paise.
- Never use floating-point arithmetic for money.
- Use database transactions for financial operations.
- Use idempotency keys for payment submissions.
- Prevent duplicate monthly invoices.
- Protect against simultaneous payment submissions.
- Preserve historical invoice amounts.
- Never permanently delete financial transactions.
- Record reversals with reasons and operator details.
- Maintain financial audit logs.
- Derive financial totals from authoritative records.
- Use Asia/Kolkata for business dates.
- Provide reconciliation tests.

## SECURITY REQUIREMENTS

- Every tenant-owned record must have institute_id.
- Enforce tenant isolation through PostgreSQL RLS.
- Validate institute membership and role in the database.
- Never trust client-provided tenant identity.
- Never expose service-role credentials in the frontend.
- Never commit secrets or credentials.
- Prevent cross-institute foreign key relationships.
- Test access isolation using two independent institutes.
- Keep receipt and student information private.
- Maintain version-controlled database migrations.

## UI/UX DESIGN SYSTEM

Create a premium, clean and practical SaaS interface.

Visual direction:

- Light theme
- Deep navy navigation
- White content surfaces
- Subtle neutral backgrounds
- Emerald green for successful payments
- Muted red for overdue amounts
- Amber for partial payments
- Professional typography
- Consistent spacing
- Accessible contrast
- Clear information hierarchy
- Minimal animations
- No excessive gradients or glassmorphism
- No unnecessary decorative elements

Desktop:

- Collapsible sidebar
- Clean top navigation
- Responsive content area

Mobile:

- Bottom navigation
- Prominent Collect Fee action
- Touch-friendly controls
- Responsive tables or card layouts
- No horizontal page overflow

## OUT OF SCOPE FOR MVP

Do not implement these features:

- Student login
- Parent portal
- Online payment gateway
- Automated WhatsApp API
- Subscription billing
- Advanced super admin dashboard
- Attendance management
- Native mobile applications
- AI chatbot
- Hostel or transport management
- Unnecessary microservices

## DEVELOPMENT RULES

- Work in small, independently verifiable phases.
- Never implement future phases without instruction.
- Keep code modular and readable.
- Avoid unnecessary abstractions.
- Avoid duplicate business logic.
- Do not rewrite working modules unnecessarily.
- Preserve existing functionality during updates.
- Use database migrations for schema changes.
- Never reset a production database.
- Include loading, empty and error states.
- Never silently ignore errors.
- Maintain a dependency lockfile.
- Maintain PROJECT_STATUS.md with completed and
  pending tasks.
- Maintain a CHANGELOG.md.
- Document important architectural decisions.

## QUALITY REQUIREMENTS

Before completing every phase:

1. Run TypeScript checks.
2. Run ESLint.
3. Run relevant automated tests.
4. Run production build.
5. Verify static export compatibility.
6. Check responsive layouts when applicable.
7. Verify existing functionality is preserved.
8. Report failures honestly.
9. Do not claim untested functionality works.

Set up GitHub Actions for automated validation.

## WORKING PROCESS

Automate everything possible within authorized access.

Whenever manual action is genuinely required from me,
provide simple, numbered instructions.

Do not ask me to manually write code.

Use clean feature branches and pull requests.

Do not merge into main without my approval.
Do not deploy to production without my approval.

## DOCUMENTATION MAINTENANCE

After every completed phase, merge, or architecture/policy change:

- Update `PROJECT_STATUS.md` and `CHANGELOG.md` with verified commits, PR status and remaining pending tasks.
- Update affected handover docs under `docs/` (`AI_HANDOVER.md`, `ARCHITECTURE.md`, `DEVELOPMENT_ROADMAP.md`, `FEATURE_STATUS.md`, `SECURITY_AND_PERMISSIONS.md`, `BACKUP_AND_RECOVERY.md`, `DEPLOYMENT_GUIDE.md`, `BUSINESS_RULES.md`, `DEVELOPER_ONBOARDING.md` and relevant RPC contracts).
- Clearly distinguish verified repo/CI facts, owner-reported hosted checks and planned features.
- Keep documentation free of credentials, tokens and real personal/student data.

## Completion report

Report implementation, folder structure, dependency versions, validation results, production build, static export, GitHub Actions status, PR link if available, known limitations and required manual steps. Stop at the end of each phase and wait for instructions.
