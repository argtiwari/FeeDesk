import type { Metadata } from "next";
import { Suspense } from "react";
import { ReceiptsAndLedgerWorkspace } from "@/components/fees/receipts-workspace";

export const metadata: Metadata = {
  title: "Receipts & Statements Prototype — MyFeeDesk",
  robots: { index: false, follow: false },
};

export default function ReceiptsPrototypePage() {
  return (
    <Suspense
      fallback={
        <div style={{ padding: 24 }}>Loading receipts &amp; statements…</div>
      }
    >
      <ReceiptsAndLedgerWorkspace />
    </Suspense>
  );
}
