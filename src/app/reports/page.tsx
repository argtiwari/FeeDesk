"use client";
import { PageHeader, useDemo, Currency } from "@/components/common";
import { Payments } from "@/components/dashboard";
import { sum } from "@/lib/demo";
export default function Reports() {
  const { payments } = useDemo();
  return (
    <>
      <PageHeader title="Reports" subtitle="Collections · Last 14 days" />
      <section className="panel block-panel">
        <div className="row mb-4">
          <h2>All payments</h2>
          <Currency value={sum(payments)} />
        </div>
        <Payments items={payments} />
      </section>
    </>
  );
}
