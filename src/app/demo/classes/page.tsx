"use client";
import { batches, fees } from "@/lib/demo";
import { Currency, PageHeader, useDemo } from "@/components/common";
export default function Classes() {
  const { students } = useDemo();
  return (
    <>
      <PageHeader title="Classes & Fees" subtitle="Monthly fee structure" />
      <section className="panel block-panel">
        {batches.map((b, i) => (
          <div className="due-row" key={b}>
            <div>
              <strong>{b}</strong>
              <small>
                {students.filter((s) => s.batch === b && s.active).length}{" "}
                active students
              </small>
            </div>
            <Currency value={fees[i]} />
          </div>
        ))}
      </section>
    </>
  );
}
