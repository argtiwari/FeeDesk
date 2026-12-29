import type { Metadata } from "next";
import { Suspense } from "react";
import { PendingFeesWorkspace } from "@/components/fees/pending-workspace";

export const metadata: Metadata = {
  title: "Pending Fees Prototype — MyFeeDesk",
  robots: { index: false, follow: false },
};

export default function PendingPrototypePage() {
  return (
    <Suspense
      fallback={<div style={{ padding: 24 }}>Loading pending fees…</div>}
    >
      <PendingFeesWorkspace />
    </Suspense>
  );
}
