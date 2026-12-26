import { Suspense } from "react";
import { ClassesWorkspace } from "@/components/classes/classes-workspace";

export const metadata = {
  title: "Classes & Batches Prototype | MyFeeDesk",
  robots: { index: false, follow: false },
};

// Development-only route (*.dev.tsx). Excluded completely from production static exports.
export default function ClassesPrototypePage() {
  return (
    <Suspense
      fallback={
        <div role="status" style={{ padding: 32 }}>
          Loading classes &amp; batches prototype…
        </div>
      }
    >
      <ClassesWorkspace />
    </Suspense>
  );
}
