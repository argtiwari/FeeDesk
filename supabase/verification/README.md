# Private beta staging rehearsal through 00600

Use the reviewed PR #10 checkout containing account settings. Nothing here authorizes hosted changes. Keep production registration, Classes and Students off. Never run a project-root database push. The repository also contains 00700, outside this rehearsal. Stop if the deployed project is already beyond the approved cutoff.

Developers can run `bash supabase/verification/offline.sh` with Node 24, Bash 5 and local PostgreSQL binaries as a non-root user. This tests version cutoffs, preflights, ledger and fixture guards in a new socket-only database. It never contacts a hosted service.

## 1. Read-only baseline

In **myfeedesk-staging** confirm the project reference against the dashboard and the preview's public URL. Check the production reference independently. The branch badge alone does not identify the project. Open SQL Editor as the trusted operator and run [ledger.sql](ledger.sql). If only the last result appears, run the individual SELECTs separately. Use this check after 00200 or later.

- Expect 00100 foundation → 00200 admissions and terms → 00300 onboarding → 00400 account settings recorded, then 00500 classes and 00600 lifecycle pending on the previously verified staging project. Compare full version strings and names. Investigate gaps, changed files, unexpected rows, unrecorded objects or unrelated pending migrations. Never repair history to make a check pass.
- Check Data API enabled, private schema unexposed, automatic grants off, RLS on every application table, anonymous access denied. Inspect function owners, restricted search paths and explicit grants against the reviewed SQL. Only service role may invoke record_logo_change among API roles. Confirm plan capacities Free 49, Starter 250 and Growth 750. Stop on any discrepancy.
- Verify private institute-logos bucket (PNG, 2097152 bytes), own_institute_logo scoped to active members and exact path, no permissive additional policy. Confirm institute-logo Edge Function revision and configuration. Avoid redeploying an already verified function. Check email sign-in, matching staging publishable key and exact approved preview origin ending in /reset-password/ in the redirect allowlist. See [recovery details](../../docs/account-settings.md). Changes need separate approval.

## 2. Recovery gate before any upgrade

- Pause writes. Record time, target, commit, migration ledger, table counts by tenant, identity/code mappings, memberships, sequence values and current grants. Keep these records encrypted outside Git. Free tier did not show managed backups.
- Require a dated, encrypted and access-restricted recovery set covering schema, public data, fee_private counters and request history where present, audit and enrollment history, matching Auth UUIDs and a supported Auth recovery method. Include Storage metadata **and separately copied object bytes**, policies, function source and configuration inventory. A public SQL dump alone cannot restore the service.
- Verify checksums and rehearse restoration into an isolated empty target with matching PostgreSQL and migrations. Reconcile seeded plans, foreign keys, identities, sequences, counters, RLS, sign-in, history, private downloads and retry behavior before recording restore time and operator approval. See [recovery notes](../../docs/database.md#backup-and-recovery). If recovery cannot be demonstrated, stop. Never overwrite the source.

## 3. One version per approval

Use Node 24 and PowerShell at repository root. Close old direct-write rehearsals before advancing. Use [00500 preflight](preflight_05b1.sql) on 00400. Review exceptions, locks, grants, names, dates and counts. Resolve issues first. For 00600 run [00600 preflight](preflight_04b1.sql) on verified 00500. Require zero integrity issues and record legacy roster totals. Never skip 00400 on a fresh rehearsal. A missing settings migration or Edge Function requires a separately reviewed installation before continuing.

```powershell
$stage = Read-Host 'Verified staging reference'
$live = Read-Host 'Production reference to exclude'
if ($stage -cnotmatch '^[a-z0-9]{20}$' -or $live -cnotmatch '^[a-z0-9]{20}$' -or $stage -eq $live) { throw 'Check references' }
npx supabase@2 login
npx supabase@2 projects list
$target = '00500'
$work = node .\supabase\verification\bundle.mjs $target
if ($LASTEXITCODE -ne 0 -or !$work) { throw 'Bundle failed' }
Get-ChildItem "$work\supabase\migrations"
npx supabase@2 --workdir "$work" link --project-ref $stage
if ($LASTEXITCODE -ne 0) { throw 'Link failed' }
npx supabase@2 --workdir "$work" migration list --linked
if ($LASTEXITCODE -ne 0) { throw 'Ledger failed' }
npx supabase@2 --workdir "$work" db push --linked --dry-run
if ($LASTEXITCODE -ne 0) { throw 'Dry run failed' }
```

The bundle copies only the approved prefix to a fresh temporary directory. Verify project identity in CLI output and exactly one expected pending file. The dry run lists files, it does not validate SQL execution. Use CLI prompts privately. **Stop for explicit approval of that target and file.** Only then, in the same window during the maintenance window:

```powershell
npx supabase@2 --workdir "$work" db push --linked
if ($LASTEXITCODE -ne 0) { throw 'Stop and reconcile' }
npx supabase@2 --workdir "$work" migration list --linked
```

Repeat ledger checks. Compare unchanged IDs, student codes, totals and counters. After 00500 verify legacy batch assignments and General classes. After 00600 verify one baseline per legacy student with unknown effective date, no direct student writes and all nine student RPCs. For the second step repeat from the target assignment with 00600, a fresh bundle, its own preflight, backup and approval. Never use include-all, linked reset or migration repair. Remove only the generated temporary workdirs after recording evidence.

## 4. Automated verification on disposable staging only

No live users or production data. Review the target separately before authorizing any fixture writes. The scripts compare the two supplied references but cannot establish ownership. Use a trusted workstation without shell transcripts or HTTP tracing. No service credential is used. Start a fresh run for every attempt. Never reuse old setup or cleanup files.

```powershell
$dir = node .\supabase\verification\prepare.mjs $stage $live
if ($LASTEXITCODE -ne 0) { throw 'Preparation failed' }
Get-Content (Join-Path $dir 'run.json')
```

1. After approval, in staging Authentication → Users create exactly the four generated addresses, auto-confirmed without invitations. Use one temporary random 24-character printable ASCII password from a password manager for this group only. Never share it. Keep the suspended account able to sign in.
2. Check the reference and review the generated setup.sql. Run the entire block once in SQL Editor. It requires the exact six-version ledger and provisions fictional Starter A (admin, accountant, suspended) and Free B (admin). No student data is seeded directly.
3. Run once from the repository root. Confirm the staging reference. Use the matching publishable key and masked local input.

```powershell
.\supabase\verification\check.ps1 -RunDirectory $dir
if (!$?) { throw 'Stop and reconcile' }
```

Require exit success and all five PASS groups. The runner uses ordinary Auth sessions and anonymous calls. It exercises settings, classes, batches, all nine student RPCs, siblings and confirmed duplicates, stale edits and explicit clearing, replay, counts, transfer, deactivation, reactivation, history, pagination, private logo replacement/removal, permissions and audit. It fills Free to 49 and rejects number 50. Direct roster writes are negative probes only. Local SQL tests cover competing transactions and expired terms. Never retry blindly after a timeout. Record only the failed check and status. Check for an existing upload and audit before recovery.

## 5. Preview and owner checks

Only with approval, rebuild the **staging preview** with matching NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Keep NEXT_PUBLIC_REGISTRATION_ENABLED=false. Start with NEXT_PUBLIC_CLASSES_ENABLED and NEXT_PUBLIC_STUDENTS_ENABLED both false. Verify neither entry appears. Try Classes alone, Students alone with existing eligible batches, then both true. Each flag change requires a new build. Verify tenant and role in the preview before testing. No production variable changes.

- Already confirmed on earlier staging by the owner: recovery email, same-browser reset and new login, used link and old password rejected, expired link unavailable, incorrect current password rejected, successful password change, global logout on second device after refresh, institute editing, plan display, logo upload/replacement/removal, initials, actor records and differing admin logo visibility. Retain this evidence unless configuration or behavior changes.
- Remaining hosted Auth evidence: malformed callback, missing verifier in another browser, resend cooldown and generic response, recovery with an existing independent workspace session, and revoked sessions unable to renew after access-token expiry. Use only controlled accounts and approved sends. A new email invalidates earlier attempts. Do not share URLs, codes or tokens.
- Use a phone and desktop for actual keyboard, reload, navigation and sign-out behavior. Check the connected roster against the runner's two active A students and full B subscription usage (49 students on Free). Verify limited accountant controls, no suspended access and no stale tenant data after account change. For a real multi-institute switch use a separately approved existing multi-member test identity. Keep generated roles and markers intact. Use an already expired test term if available for read-only behavior. Never change pricing or expire a real subscription for a test.
- Review redacted results, conflicts and timestamps. Record the exact build and sign-off. CI browser fixtures and local PostgreSQL do not certify hosted Auth, Storage or PostgREST.

## 6. Retirement and rollback

On success or partial failure reconcile IDs and any remaining logo first. Remove only the test logo via the authorized admin path. Review the matching retire.sql and run it as one block after approval. It suspends only the four matched memberships, preserving immutable history. Confirm all four suspended, revoke their sessions and disable those exact Auth accounts through approved administrative controls. Do not delete referenced users or bypass guards. Discard the temporary password. Keep run identifiers restricted until retirement is confirmed.

On failure freeze writes, disable both staging flags and rebuild the last compatible preview after approval. Keep schema and records intact. Check ledger and actual objects for partial changes. Reconcile uncertain writes with their original request keys, audit and history. Use a reviewed forward fix or separately approved restoration to a fresh target with validated cutover. Do not downgrade a client to direct student writes.
