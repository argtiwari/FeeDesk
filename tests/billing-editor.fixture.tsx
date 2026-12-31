// Bundled in memory by Playwright. No application route or Supabase client.
import {
  billingOperation,
  createBillingAdapter,
  type BillingSession,
} from "../src/lib/billing-adapter";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { BillingSettingsEditor } from "../src/components/account/fees/billing-settings-editor";
import { billingSource, type BillingPayload } from "../src/lib/billing-form";
import type { BillingSettings } from "../src/lib/fees-api";
const root = createRoot(document.getElementById("root")!);
const calls: BillingPayload[] = [];
type Result = "preview" | "rejected" | "uncertain";
const pending: ((outcome: Result | "throw") => void)[] = [];
const fixture = {
  calls,
  finish: (outcome: Result | "throw", index = pending.length - 1) =>
    pending[index](outcome),
  dispose: () => flushSync(() => root.render(null)),
  render: (id: string, row: BillingSettings | null | undefined) =>
    flushSync(() =>
      root.render(
        <BillingSettingsEditor
          instituteId={id}
          settings={row}
          onCancel={() => root.render(null)}
          onPreview={(payload) => {
            calls.push(payload);
            return new Promise<Result>((resolve, reject) => {
              pending.push((outcome) =>
                outcome === "throw"
                  ? reject(new Error("Interrupted preview"))
                  : resolve(outcome),
              );
            });
          }}
        />,
      ),
    ),
};
declare global {
  interface Window {
    billing: typeof fixture;
  }
}
window.billing = fixture;

// Separate test-only host. Every login, actor or institute change creates a
// fresh editor. A temporary settings refresh reuses the existing session.
let active: BillingSession | null = null;
let epoch = 0;
const requests: (BillingPayload & { p_request_key: string })[] = [];
const responders: ((response: unknown) => void)[] = [];
let revalidate: (row: BillingSettings | null | undefined) => void = () => {};
function closeBilling() {
  active = null;
  mockBilling.readback = null;
  revalidate = () => {};
  root.render(<p role="alert">Billing access ended.</p>);
}
const mockBilling = {
  requests,
  close: closeBilling,
  revalidate: (row: BillingSettings | null | undefined) => revalidate(row),
  respond: (response: unknown, index = requests.length - 1) =>
    responders[index](response),
  open(actorId: string, instituteId: string, initial: BillingSettings | null) {
    const source = billingSource(instituteId, initial);
    if (!source) return closeBilling();
    const owner: BillingSession = {
      actorId,
      instituteId,
      epoch: ++epoch,
      operation: billingOperation,
      role: "admin",
      activeTerm: true,
    };
    active = owner;

    const submit = createBillingAdapter(source, owner, {
      current: () => active,
      executeMock: (_scope, payload) =>
        new Promise((resolve) => {
          // Synthetic keys only. The editor never receives or supplies one.
          requests.push({
            ...payload,
            p_request_key: "fixture-only-" + requests.length,
          });
          responders.push(resolve);
        }),
      refresh: async () => mockBilling.readback,
    });
    revalidate = (row) => {
      if (active !== owner) return;
      root.render(
        <BillingSettingsEditor
          key={owner.epoch}
          instituteId={instituteId}
          settings={row}
          onCancel={closeBilling}
          onPreview={async (payload) => {
            const result = await submit(payload);
            if (active !== owner) return "uncertain";
            if (result.kind === "confirmed") {
              active = null;
              root.render(
                <p role="status">
                  Mock confirmation received. No real settings were saved.
                  Refresh {result.refresh}.
                </p>,
              );
              return "preview";
            }
            if (result.kind === "rejected") {
              if (result.reason === "access") closeBilling();
              if (result.reason === "stale") return "stale";
              return "rejected";
            }
            return "uncertain";
          }}
        />,
      );
    };
    revalidate(initial);
    mockBilling.readback = initial;
  },
  readback: null as BillingSettings | null,
};
declare global {
  interface Window {
    mockBilling: typeof mockBilling;
  }
}
window.mockBilling = mockBilling;
