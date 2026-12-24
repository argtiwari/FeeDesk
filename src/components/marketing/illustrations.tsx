import { Check } from "lucide-react";
import { money } from "@/lib/demo";
import Image from "next/image";

export function Comparison() {
  const rows = [
    { name: "Aarav Singh", fee: 150000, paid: 100000 },
    { name: "Riya Patel", fee: 120000, paid: 120000 },
    { name: "Kabir Shah", fee: 150000, paid: 100000 },
  ];
  const first = rows[0];
  return (
    <div className="compare">
      <div className="ledger-paper">
        <div className="sheet-lines">
          <div className="ink-title">Monthly fees</div>
          <div className="ink-row">
            <span>Name</span>
            <span>Fees</span>
            <span>Paid</span>
            <span>Due</span>
          </div>
          {rows.map((r) => (
            <div key={r.name} className="ink-row">
              <span>{r.name.split(" ")[0]}</span>
              <span>{money(r.fee)}</span>
              <span>{money(r.paid)}</span>
              <span>{money(r.fee - r.paid)}</span>
            </div>
          ))}
          <div className="hand-sum">
            {money(first.fee)} − {money(first.paid)} ={" "}
            {money(first.fee - first.paid)}
          </div>
        </div>
      </div>
      <svg viewBox="0 0 150 70" className="turn" aria-hidden="true">
        <path
          d="M5 14 Q55 93 140 20 M105 20 141 17 132 50"
          stroke="#14583e"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="6"
          fill="none"
        />
      </svg>
      <div className="slip">
        <Image
          src="/brand/wordmark-light.svg"
          width={128}
          height={20}
          alt="MyFeeDesk"
        />
        <h3>
          <Check strokeWidth={3} />
          Payment received
        </h3>
        <dl>
          {[
            ["Student", first.name],
            ["Total fee", money(first.fee)],
            ["Payment received", money(first.paid)],
            ["Remaining balance", money(first.fee - first.paid)],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
