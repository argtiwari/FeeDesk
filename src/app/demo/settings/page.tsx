import { academy } from "@/lib/demo";
import { PageHeader } from "@/components/common";
export default function Settings() {
  return (
    <>
      <PageHeader title="Institute Settings" subtitle="Read-only preview" />
      <div className="panel block-panel ledger">
        <h2>{academy.name}</h2>
        <div>
          Currency<strong>INR (₹)</strong>
        </div>
        <div>
          Time zone<strong>Asia/Kolkata</strong>
        </div>
      </div>
    </>
  );
}
