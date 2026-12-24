"use client";
import { useState, useEffect, useRef } from "react";
import {
  Check,
  ClipboardList,
  RotateCcw,
  ArrowRight,
  X,
  ChevronRight,
} from "lucide-react";
import { methods, money, parseAmount, type Method } from "@/lib/demo";
import {
  applyPayment,
  sampleLedger,
  totals,
  type Entry,
} from "@/lib/sample-register";

function PaymentDialog({
  entry,
  confirm,
  dismiss,
}: {
  entry: Entry;
  confirm: (amount: number) => void;
  dismiss: () => void;
}) {
  const balance = entry.fee - entry.paid;
  const [stage, setStage] = useState<"enter" | "review" | "receipt">(
    balance ? "enter" : "receipt",
  );
  const [value, setValue] = useState("");
  const [method, setMethod] = useState<Method>("Cash");
  const [touched, setTouched] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const amount = parseAmount(value, balance);
  const valid = typeof amount === "number";
  const remaining = valid ? balance - amount : balance;
  const receipt = stage === "receipt";
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    dialog.current?.scrollTo(0, 0);
  }, [stage]);
  function close() {
    dialog.current?.close();
    dismiss();
  }
  return (
    <dialog
      className="simulation"
      ref={dialog}
      aria-labelledby="payment-title"
      onCancel={close}
      onClick={(e) => {
        if (e.currentTarget === e.target) close();
      }}
    >
      <div className="sim-inner">
        <div className="sim-header">
          <span>Sample data · Simulation only</span>
          <button aria-label="Close" onClick={close}>
            <X size={21} />
          </button>
        </div>
        {receipt && <Check className="sim-check" size={46} />}
        <h3
          id="payment-title"
          ref={heading}
          tabIndex={-1}
          aria-describedby={receipt ? "sample-totals" : undefined}
        >
          {!balance
            ? "Paid in full"
            : receipt
              ? "Simulated receipt"
              : stage === "review"
                ? "Review payment"
                : "Try a payment"}
        </h3>
        <p className="sim-student">{entry.name}</p>
        {stage === "enter" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setTouched(true);
              if (valid) setStage("review");
              else field.current?.focus();
            }}
          >
            <p className="sim-line">
              Outstanding <strong>{money(balance)}</strong>
            </p>
            <label>
              Payment amount (₹)
              <input
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                ref={field}
                value={value}
                aria-invalid={touched && !valid}
                aria-describedby={touched && !valid ? "sim-error" : undefined}
                onChange={(e) => {
                  setValue(e.target.value);
                  setTouched(true);
                }}
              />
            </label>
            {touched && !valid && (
              <p id="sim-error" role="alert">
                {amount}
              </p>
            )}
            <fieldset>
              <legend>Payment method</legend>
              <div className="sim-methods">
                {methods.map((m) => (
                  <button
                    type="button"
                    key={m}
                    aria-pressed={m === method}
                    onClick={() => setMethod(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </fieldset>
            <p className="sim-line" aria-live="polite">
              Remaining balance{" "}
              <strong>{valid || !value ? money(remaining) : "—"}</strong>
            </p>
            <button className="cta">
              Review payment <ArrowRight size={18} />
            </button>
          </form>
        ) : (
          <>
            <dl>
              <div>
                <dt>Total fee</dt>
                <dd>{money(entry.fee)}</dd>
              </div>
              {entry.paid > 0 && (
                <div>
                  <dt>{balance ? "Previously paid" : "Paid"}</dt>
                  <dd>{money(entry.paid)}</dd>
                </div>
              )}
              {valid && (
                <>
                  <div>
                    <dt>Payment method</dt>
                    <dd>{method}</dd>
                  </div>
                  <div>
                    <dt>{receipt ? "Payment received" : "Payment amount"}</dt>
                    <dd>{money(amount)}</dd>
                  </div>
                </>
              )}
              <div>
                <dt>Remaining balance</dt>
                <dd>{money(remaining)}</dd>
              </div>
            </dl>
            {receipt ? (
              <button className="cta" onClick={close}>
                Back to register
              </button>
            ) : (
              valid && (
                <>
                  <button
                    className="cta"
                    onClick={() => {
                      confirm(amount);
                      setStage("receipt");
                    }}
                  >
                    Confirm simulation <Check size={18} />
                  </button>
                  <button
                    className="sim-edit"
                    onClick={() => setStage("enter")}
                  >
                    Edit payment
                  </button>
                </>
              )
            )}
          </>
        )}
        <p className="sim-note">No money moves. Changes stay on this page.</p>
      </div>
    </dialog>
  );
}

export default function Register() {
  const [rows, setRows] = useState<readonly Entry[]>(sampleLedger);
  const [selected, select] = useState<Entry | null>(null);
  const { total, collected, pending } = totals(rows);
  return (
    <div className="register">
      <div className="register-top">
        <ClipboardList />
        <h2>Fee Register</h2>
        <span>Sample data</span>
      </div>
      <div className="register-guide">Select a student to try a payment.</div>
      <table aria-label="Sample fee register">
        <thead>
          <tr>
            <th>Student</th>
            <th>Fee amount</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const { fee, paid, name } = row;
            const status = paid === fee ? "Paid" : paid ? "Partial" : "Due";
            return (
              <tr key={name}>
                <td>
                  <button
                    aria-haspopup="dialog"
                    onClick={(e) => {
                      e.currentTarget.focus({ preventScroll: true });
                      select(row);
                    }}
                  >
                    <span aria-hidden="true">{name[0]}</span>
                    {name}
                  </button>
                </td>
                <td>
                  {money(fee)}
                  {status === "Partial" && (
                    <small>{money(fee - paid)} left</small>
                  )}
                </td>
                <td>
                  <span key={status} data-state={status}>
                    {status}
                  </span>
                  <ChevronRight aria-hidden="true" size={15} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div
        className="register-total"
        id="sample-totals"
        role="status"
        aria-atomic="true"
      >
        <div>
          Collected <strong>{money(collected)}</strong>
        </div>
        <div>
          Pending <strong>{money(pending)}</strong>
        </div>
        <div
          className="progress"
          role="progressbar"
          aria-label="Fees collected"
          aria-valuenow={collected}
          aria-valuemax={total}
          aria-valuetext={money(collected) + " of " + money(total)}
        >
          <div style={{ width: (collected * 100) / total + "%" }} />
        </div>
      </div>
      <button
        className="reset-sample"
        onClick={() => setRows(sampleLedger)}
        disabled={rows === sampleLedger}
      >
        <RotateCcw size={15} /> Reset demo
      </button>
      {selected && (
        <PaymentDialog
          entry={selected}
          dismiss={() => select(null)}
          confirm={(amount) =>
            setRows((current) => applyPayment(current, selected, amount))
          }
        />
      )}
    </div>
  );
}
