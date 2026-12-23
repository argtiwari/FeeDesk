import { ClipboardList, Check } from "lucide-react";
import { money } from "@/lib/demo";
import Image from "next/image";

const register = [
  { name: "Aarav Singh", fee: 150000, paid: 0 },
  { name: "Riya Patel", fee: 120000, paid: 120000 },
  { name: "Kabir Shah", fee: 150000, paid: 100000 },
  { name: "Ananya Rao", fee: 180000, paid: 180000 },
];
export function Register() {
  const collected = register.reduce((sum, s) => sum + s.paid, 0);
  const total = register.reduce((sum, s) => sum + s.fee, 0);
  return (
    <div className="register">
      <div className="register-top">
        <ClipboardList />
        <h2>Fee Register</h2>
        <span>Sample data</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Student</th>
            <th>Fee amount</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {register.map(({ name, fee, paid }) => {
            const status = paid === fee ? "Paid" : paid ? "Partial" : "Due";
            return (
              <tr key={name}>
                <td>
                  <span>{name[0]}</span>
                  {name}
                </td>
                <td>{money(fee)}</td>
                <td>
                  <span data-state={status}>{status}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="register-total">
        <div>
          Collected <strong>{money(collected)}</strong>
        </div>
        <div>
          Pending <strong>{money(total - collected)}</strong>
        </div>
        <div className="progress">
          <div style={{ width: (collected * 100) / total + "%" }} />
        </div>
      </div>
    </div>
  );
}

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
