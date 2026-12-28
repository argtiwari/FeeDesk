# MyFeeDesk · Hosted security rehearsal

Use a separate, disposable **staging** project with the reviewed migrations through 20261226000500 (after separate approval), normal RLS and grants, Data API enabled and email/password sign-in available. Keep fee_private outside the exposed schemas. No real users or records. Never use the current live project. This is a manual test, outside CI.

**Version boundary.** Finish cleanup before 00600. The 00500 rehearsal depends on direct student writes and deletion of disposable fixtures. It is incompatible with RPC-only writes and append-only history. Do not reuse old generated files on an upgraded project. Use the local lifecycle suite and a separately approved, disposable RPC rehearsal for 00600.

## 1. Prepare offline

Open PowerShell in this folder with Node.js 24 installed. No npm install is needed. Copy the two 20-character references from Project Settings. The live reference only guards against accidental targeting. The script cannot verify which project you own.

```powershell
$stage = Read-Host 'Disposable staging project reference'
$live = Read-Host 'Live project reference to exclude'
$output = node .\prepare.mjs $stage $live
if ($LASTEXITCODE -ne 0) { throw 'Preparation failed' }
$dir = $output
Get-Content (Join-Path $dir 'run.json')
```

The generated folder contains identifiers, setup.sql and cleanup.sql. Review them. **Stop here until staging writes and removal of these test records are approved.** Keep the folder until cleanup finishes. Never put it under migrations or share it.

## 2. Provision with a trusted staging operator

1. Check the staging reference in the dashboard URL. In Authentication → Users → Add user → Create new user, create exactly the four generated emails in run.json. Auto-confirm each without sending invitations. Use a password manager to generate one temporary random password of 24 ASCII letters, digits and symbols for this disposable group only. Never reuse it. The suspended user needs a working Auth login to test membership suspension.
2. In staging SQL Editor review and run that folder's entire setup.sql once. It atomically provisions Starter A (admin, accountant, suspended accountant) and Free B (admin). No existing rows are updated. If setup fails, verify rollback and remove only newly created Auth accounts. Never rerun setup on an existing fixture.

## 3. Check as ordinary clients

From the same PowerShell window run the following once. Use only the staging **publishable** key from Settings → API Keys. The masked password travels to Node over standard input. No admin, secret or service-role key is accepted. Avoid shell transcripts, HTTP tracing and shared machines.

```powershell
.\check.ps1 -RunDirectory $dir
```

Confirm the staging reference. The runner signs in four times and also sends anonymous requests without a user token. It uses admin RPCs for ongoing sessions, classes and default batches, then admits fictional students. Use the matching scripts from the deployed revision for older schemas. Expect four PASS lines covering identity and tenant isolation, admission and edits, protected records, then quota rollback. A single bulk request tries to exceed Starter by one student. It must fail with the expected database error and leave only two A students. Local database tests separately cover competing writers and term expiry.

An empty response to a filtered update can indicate RLS enforcement. The runner rechecks affected records. A wrong login, rate limit, unexpected API response or missing grant fails the run. Stop on failure and investigate without weakening policies. Record the failed check and HTTP status only. Avoid copying tokens or raw responses. Each retry needs a fresh fixture.

## 4. Clean up only this run

After success or a partial test, verify the reference and exact IDs against run.json. Check the two institutes contain only this run's records. Review and execute the matching cleanup.sql as one block in staging SQL Editor. It removes only the tagged tenants and their dependent rows, including their test audit entries and private counters, and four matching profiles. It checks ownership and rolls back on mismatch. Never broaden filters or bypass a refusal.

After successful cleanup, delete only the four exact emails from staging Authentication → Users. Verify the fixture is gone and discard the temporary password and folder. No project reset, RLS change, schema change or migration history edit is needed.
