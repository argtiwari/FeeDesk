# Phase 03C staging guide

Use the [consolidated staging workflow](../supabase/verification/README.md) for the approved migration cutoff, ledger, recovery gate, existing private bucket and institute-logo verification. The owner already verified 00400 and the function on staging. Do not repeat provisioning or previously successful checks. The steps below are reference instructions for a fresh environment or approved troubleshooting only.

## Recovery reference

1. Use a trusted origin. For a local staging build use `http://localhost:3000`. In Authentication → URL Configuration add the exact redirect `http://localhost:3000/reset-password/`. Preserve existing registration URLs. For a staging website replace the origin in both places with its exact HTTPS origin. Do not use wildcard redirects.
2. **Keep the standard Supabase Reset Password email unchanged.** Its default `{{ .ConfirmationURL }}` link works with PKCE. No template editor or custom SMTP is required for this path. Recovery alone requires no database migration or Edge Function.
3. Keep email/password enabled. Use the existing staging mail delivery setup, disable click tracking, check OTP expiry and set an appropriate rate limit. The default Supabase sender only serves project team addresses. The UI cooldown is 60 seconds. Enable the current-password requirement for authenticated password changes if supported by the project. Confirm the recovery flow still works with those settings.
4. In untracked `.env.local` set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the staging project URL and matching publishable key. Leave `NEXT_PUBLIC_REGISTRATION_ENABLED=false` for this test. Run `npm ci`, then `npm run dev`. Use `http://localhost:3000/login/`. For a static preview rebuild after setting the two public variables.
5. After approval to send staging email, use a controlled account. Request a reset at `/forgot-password/`. Open the newest email in the **same browser profile and origin** that requested it, within one hour. Another tab is fine. Avoid an email app’s embedded browser or a different device. After Supabase redirects to `/reset-password/?code=…`, select Continue promptly, set the password and sign in again. If the link expired, storage was cleared or the browser changed, request a new link in the intended browser. Check link reuse fails. Try an incorrect current password, then change it correctly. Test global sign-out with two sessions. Revoked refresh tokens cannot renew sessions, but existing access tokens may remain valid until expiry.
6. In Settings check personal edits, institute read-only access as accountant, active admin edits, quota counts, logo preview, replacement, removal and the audit log. Confirm a different institute cannot download the private logo. Use fictional records and a non-sensitive logo. Never paste tokens or passwords into reports.

### Optional custom template later

Only if you later enable custom SMTP and edit the template, the existing fragment link also works. Use a fixed, trusted origin in place of localhost for staging. Keep the signup template separate.

```html
<a href="http://localhost:3000/reset-password/#token_hash={{ .TokenHash }}">
  Reset your MyFeeDesk password
</a>
```

## Access and data

- Only the verified Auth email and active membership supply identity and role. Profile writes are limited to the caller's display name and Indian mobile. The migration copies approved mobile, institute type, state and city for existing and future approvals. Official contact details are separate from private applicant contacts. Existing institute edits retain the previous audit trigger.
- Institute edits require active admin membership and a current term. The plan_usage RPC verifies membership and returns aggregate counts, limits and subscription details without granting access to another user's profile or roster. Dates use Asia/Kolkata.
- The SDK sends an S256 challenge. Only its latest recovery verifier and expiry are retained in project-scoped local storage. The callback removes the verifier before exchange and rejects expired entries. Supabase enforces its own link and authorization code lifetimes. The browser strips the query or fragment before verification, ignores external destinations and keeps recovery sessions in memory. The custom fragment path uses verifyOtp with type recovery. Credential changes use a separate password login and compare the verified user ID. No passwords are saved by the app.
- Browsers decode JPG, PNG or WebP up to 2 MiB and scale proportionally to at most 512 × 512. The Edge Function accepts only bounded, verified RGB/RGBA PNG data. It checks checksums, dimensions, inflated size and row filters, stripping ancillary metadata. Only the canonical private path `<institute UUID>/logo.png` can be replaced or removed. No public URLs or signature images.
- The function disables the gateway's legacy JWT check in config.toml. It forwards the caller's bearer token to PostgREST, which validates it and returns the authorized admin UUID via logo_admin_id. Missing, invalid, inactive and non-admin requests fail closed. Only after authorization does the function use the server credential. Storage mutations and audit writes are separate service calls. If audit fails after a write, the function reports failure. Reload and reconcile before retrying.
- On rollout issues revert the staging web build, preserve data, inspect function status and fix forward with a new migration. Never reset the database or delete Storage rows using SQL.
