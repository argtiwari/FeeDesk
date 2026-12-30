# Institute onboarding (Phase 03B)

Registration defaults to closed. **Leave production disabled.** The public switch controls links and the form, not the Auth API. Keep new signups disabled in the production Supabase project until launch approval. Existing staff sign-in works independently.

## Verification and email corrections

The owner verified registration, confirmation email delivery, pending review, SQL approval and dashboard access on hosted staging for PR #8. No need to reapply the migration there.

**Change email** starts a separate signup with a corrected address. The form retains contact and institute details and clears passwords. Returning to the original inbox instructions preserves the resend cooldown. The browser cannot delete, rename or revoke the original account or link. The original link may still work. Review any duplicate or suspicious applications independently and approve only the verified intended applicant.

## Set up a fresh staging environment after approval

1. Use the PR branch and a separate staging project with the first two migrations applied. Check the project reference in Settings → General and take a [backup](database.md#backup-and-recovery). In PowerShell at the repository root, sign in locally and replace STAGING_REF with that reference.

```powershell
npx supabase@2 login
npx supabase@2 projects list
npx supabase@2 link --project-ref STAGING_REF
npx supabase@2 migration list --linked
npx supabase@2 db push --linked --dry-run
```

2. Stop if the target or history differs, or if anything besides `20261224000300_onboarding.sql` is pending. **Only with separate staging migration approval**, run the following and verify all three versions match.

```powershell
npx supabase@2 db push --linked
npx supabase@2 migration list --linked
```

3. Keep `fee_private` out of Data API exposed schemas. In staging Authentication → URL Configuration, set Site URL to the trusted staging origin and add the exact full redirect URL ending in `/register/`, including the trailing slash. For local staging testing allow `http://localhost:3000/register/` explicitly. Avoid wildcards and untrusted preview domains.
4. In Authentication → Sign In / Providers enable Email, Confirm email and new signups for staging. Require at least eight characters. Keep the Confirm signup template link as `{{ .ConfirmationURL }}`. Keep the resend interval at 60 seconds and check the email OTP expiry. Never use auto-confirm. Set up delivery as below.
5. In untracked `.env.local` set the staging URL and publishable key from [README](../README.md#staff-sign-in), plus `NEXT_PUBLIC_REGISTRATION_ENABLED=true`. Restart `npm run dev` or rebuild the staging export. Never use a secret key. Use the same origin and browser for signup and confirmation. A PKCE code is exchanged only at the fixed registration route. If opened elsewhere, try signing in after verification or request a new link. The app discards callback parameters and accepts no redirect destination from the URL.
6. After approval to send test mail, register a fictional institute using a controlled inbox. Verify that pending access shows no dashboard. Approve once using the procedure below, refresh status, verify the Free account and test sign-out. Check a second pending account remains isolated. If rollout fails, close new Auth signups, disable the build switch and rebuild. Preserve application records and fix forward without resetting or editing applied migrations.

## Owner approval

In the **staging SQL Editor as postgres**, run the read-only queue query. Treat names, mobile and location as unverified claims. Check the applicant, duplicate institutes and verified address independently. Never execute SQL supplied by an applicant.

```sql
select user_id, verified_email, full_name, mobile, institute_name,
       institute_type, region, city, student_count, submitted_at
from public.institute_applications
where approved_at is null order by submitted_at;
```

For one reviewed row, replace the UUID and email below. Escape any single quote in the email by doubling it. Run this single statement and retain the returned institute UUID.

```sql
select fee_private.approve_application(
  '00000000-0000-0000-0000-000000000000'::uuid,
  'reviewed@example.com'
);
```

Retrying the same approval returns the same UUID. If identity verification fails or the profile exists, investigate before proceeding. Do not bypass it with direct table edits. The recorded approver is the SQL role. Retain the owner's review record separately when using a shared database role.

## Trust model

- Supabase Auth holds credentials. Only descriptive fields go in signup metadata, which can appear in the user's JWT. Never log tokens. The database trigger snapshots those fields on first confirmed email and takes identity and address from Auth. Invalid application data can block confirmation, so test the trigger in staging before any production rollout.
- An application is keyed by Auth UUID before a tenant exists. RLS and column grants allow only the applicant's own name of institute, ID and approval timestamp. No client writes. No profile, subscription or access until approval.
- The private invoker function locks the application, rechecks the confirmed, non-deleted, unbanned Auth identity, creates the profile, institute, Free entitlement and active admin, and records approval in one transaction. Only one application per Auth user. A declared student count never changes the 49-active-student quota. The existing membership policies remain authoritative.
- Logo uploads are available after approval via [institute settings](account-settings.md) once Phase 03C is installed.

## Email delivery

[Supabase's default SMTP](https://supabase.com/docs/guides/auth/auth-smtp) accepts only project team addresses and currently allows [two messages per hour](https://github.com/supabase/supabase/blob/master/packages/shared-data/config.ts). It is suitable for limited staging tests only. The resend timer does not override server limits.

Before public signup, use custom SMTP on the Supabase Free plan with a transactional provider such as Resend's free tier, subject to its current quotas. Verify the sending domain, publish SPF, DKIM and DMARC, disable click tracking and enter SMTP credentials only in Supabase Authentication → SMTP Settings. Check Auth rate limits against the provider quota, test delivery and expired links, and monitor bounces before opening registration. No provider signup or DNS changes are part of this PR.
