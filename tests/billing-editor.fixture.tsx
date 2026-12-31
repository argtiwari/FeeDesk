// Bundled in memory by Playwright. No application route or Supabase client.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { BillingSettingsEditor } from "../src/components/account/fees/billing-settings-editor";
import type { BillingPayload } from "../src/lib/billing-form";
import type { BillingSettings } from "../src/lib/fees-api";
const root = createRoot(document.getElementById("root")!);
const calls: BillingPayload[] = [];
type Result = "preview" | "rejected" | "uncertain";
let resolvePreview: (outcome: Result) => void;
const fixture = {
  calls,
  finish: (outcome: Result) => resolvePreview(outcome),
  render: (id: string, row: BillingSettings | null | undefined) =>
    flushSync(() =>
      root.render(
        <BillingSettingsEditor
          instituteId={id}
          settings={row}
          onCancel={() => root.render(null)}
          onPreview={(payload) => {
            calls.push(payload);
            return new Promise<Result>((resolve) => {
              resolvePreview = resolve;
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
