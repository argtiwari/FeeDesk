import type { Metadata } from "next";
import { Suspense } from "react";
import { FeeOverviewWorkspace } from "@/components/fees/fee-overview";

export const metadata: Metadata = {
  title: "Fees & Dashboard Prototype — MyFeeDesk",
  robots: { index: false, follow: false },
};

export default function FeesPrototypePage() {
  return (
    <Suspense
      fallback={<div style={{ padding: 24 }}>Loading fee dashboard…</div>}
    >
      <FeeOverviewWorkspace />
    </Suspense>
  );
}
