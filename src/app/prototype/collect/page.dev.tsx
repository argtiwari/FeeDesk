import type { Metadata } from "next";
import { Suspense } from "react";
import { CollectFeeWorkspace } from "@/components/fees/collect-workspace";

export const metadata: Metadata = {
  title: "Collect Fees Prototype — MyFeeDesk",
  robots: { index: false, follow: false },
};

export default function CollectPrototypePage() {
  return (
    <Suspense
      fallback={
        <div style={{ padding: 24 }}>Loading collection workspace…</div>
      }
    >
      <CollectFeeWorkspace />
    </Suspense>
  );
}
