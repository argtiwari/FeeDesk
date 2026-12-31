# Billing settings adapter · 06C.1B.2

This is a mock-only contract exercise. The only editor host using the adapter is the in-memory Playwright fixture. It has no route, credentials, Supabase import or production entry point.

## Boundary

Create one adapter per verified Admin editing session using the frozen source from `billingSource`. Keep that source through temporary refreshes. A new actor, institute or login epoch requires a new editor. Confirmed access loss disposes the editor immediately. The host must also discard delayed callbacks for disposed sessions.

The editor and adapter use the nine non-key arguments from `buildBillingPayload`. The adapter checks the original version and generation mode, rejects unknown fields and freezes the primitive values before invoking the mock. The fixture alone supplies a synthetic `p_request_key`. It records the arguments in memory. It never calls a database.

[Migration 000700](../supabase/migrations/20261229000700_fee_generation_foundation.sql) defines the actual write. It locks the subscription, rechecks Admin and term eligibility, then checks the tenant key, actor, operation and payload hash before the version check. New writes seed default categories and save settings, audit and replay evidence in one transaction. The key is trimmed and must have 8–128 characters with no whitespace. Creation sends null (SQL also accepts zero), returning version 1. Updates send the original version and return its successor. Both discount fields must be included.

## Evidence

The injected mock projects only HTTP status, data and error (code and message). This is an internal test transport, separate from the SQL response. A 200 response requires null error, boolean replayed and a complete settings row matching the submitted tenant, updating actor, successor version and all values. A replay may be historical. A separate mocked read of the latest authorized settings reports current, newer or unavailable. A failed read never reverses confirmation.

The tests model coherent 403/42501 access denial, 400 or 409/40001 stale version, and 400/23514 or 23502 input rejection. Only explicit input rejection unlocks further editing in the same adapter. HTTP mappings need verification before integration. Ambiguous 22023, conflicting responses, 408, 429, 5xx, transport failures and missing evidence remain uncertain. Refresh cannot settle them. Blocked means the caller cannot proceed or publish a result to that session. It says nothing about database commit.

## Before any real connection

Require independent acceptance of the shared financial intent lifecycle and H1 confidentiality changes. The reviewed lifecycle must own attempt identity, request keys, persistent uncertainty, cross-session guards and reconciliation. The adapter has only an in-memory submission guard. It cannot recover a commit after disposal, tab loss or a device change. There is no authoritative outcome lookup implemented here. Do not enable financial writes based on these simulated tests.
