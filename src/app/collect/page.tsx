"use client";
import { useState, useRef, useEffect } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, ReceiptText } from "lucide-react";
import {
  matches,
  methods,
  parseAmount,
  type Student,
  type Method,
} from "@/lib/demo";
import {
  Currency,
  Empty,
  Identity,
  PageHeader,
  SearchInput,
  useDemo,
} from "@/components/common";
import { useFilters } from "@/components/directory";
import { MethodIcon } from "@/components/dashboard";
import { Button } from "@/components/ui/button";

function Breakdown({ student: s }: { student: Student }) {
  return (
    <div className="ledger">
      <div>
        Previous dues
        <Currency value={s.previous} />
      </div>
      <div>
        Current month fees
        <Currency value={s.current} />
      </div>
      <div className="total">
        Total payable
        <Currency value={s.balance} />
      </div>
    </div>
  );
}
function PaymentReview({
  student: s,
  amount,
  method,
  reference,
}: {
  student: Student;
  amount: number;
  method: Method;
  reference: string;
}) {
  return (
    <div className="ledger">
      <div>
        Total payable
        <Currency value={s.balance} />
      </div>
      <div>
        Payment method<strong>{method}</strong>
      </div>
      {reference && (
        <div>
          Reference<strong>{reference}</strong>
        </div>
      )}
      <div>
        Payment amount
        <Currency value={amount} />
      </div>
      <div className="total">
        Remaining balance
        <Currency value={s.balance - amount} />
      </div>
    </div>
  );
}
function Panel({
  student: s,
  clear,
}: {
  student: Student;
  clear: (reset?: boolean) => void;
}) {
  const [step, setStep] = useState(2);
  const [value, setValue] = useState("");
  const [method, setMethod] = useState<Method>("Cash");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const timer = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (window.innerWidth < 1024 || step >= 4) {
      panel.current?.focus({ preventScroll: true });
      document.querySelector(".workspace")?.scrollTo(0, 0);
      window.scrollTo(0, 0);
    }
  }, [step]);
  const amount = parseAmount(value, s.balance);
  const valid = typeof amount === "number";
  return (
    <section className="panel pay-panel stack" ref={panel} tabIndex={-1}>
      {step !== 5 && (
        <button
          disabled={busy}
          className={"link " + (step < 4 ? "lg:hidden" : "")}
          onClick={() => (step === 2 ? clear() : setStep(step === 4 ? 3 : 2))}
        >
          <ArrowLeft size={17} />
          {step === 2
            ? "Change student"
            : step === 4
              ? "Edit payment"
              : "Fee breakdown"}
        </button>
      )}
      {step === 5 ? (
        <div className="success">
          <CheckCircle2 size={42} />
          <h2>Simulated payment successful</h2>
          <p>No money moved. Demo balances are unchanged.</p>
        </div>
      ) : (
        <h2>
          {step === 4 ? (
            "Review payment"
          ) : (
            <>
              <span className="lg:hidden">
                Step {step} of 5 ·{" "}
                {step === 2 ? "Fee breakdown" : "Payment details"}
              </span>
              <span className="hidden lg:inline">Payment details</span>
            </>
          )}
        </h2>
      )}
      <Identity
        student={s}
        detail={s.id + " · " + s.batch + " · " + s.mobile}
      />
      {step < 4 ? (
        <>
          <div className={step === 3 ? "hidden lg:block" : ""}>
            <Breakdown student={s} />
          </div>
          {step === 2 && (
            <Button
              variant="payment"
              className="min-h-12 lg:hidden"
              onClick={() => setStep(3)}
            >
              Enter payment <ArrowRight size={18} />
            </Button>
          )}
          <form
            className={step === 2 ? "hidden lg:grid gap-4" : "grid gap-4"}
            onSubmit={(e) => {
              e.preventDefault();
              setTouched(true);
              if (valid) setStep(4);
              else field.current?.focus();
            }}
          >
            <label>
              Pay amount (₹)
              <input
                className="pay-input"
                inputMode="decimal"
                ref={field}
                placeholder="0.00"
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setTouched(true);
                }}
                aria-invalid={touched && !valid}
                aria-describedby="error"
              />
            </label>
            {touched && !valid && (
              <p id="error" className="red" role="alert">
                {amount}
              </p>
            )}
            <fieldset>
              <legend>Payment method</legend>
              <div className="methods">
                {methods.map((m) => (
                  <button
                    type="button"
                    key={m}
                    onClick={() => setMethod(m)}
                    aria-pressed={method === m}
                  >
                    <MethodIcon method={m} />
                    {m}
                  </button>
                ))}
              </div>
            </fieldset>
            <label>
              Transaction reference (optional)
              <input
                maxLength={40}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Enter reference"
              />
            </label>
            <div className="row remaining" aria-live="polite">
              Remaining balance{" "}
              {valid ? (
                <Currency value={s.balance - amount} />
              ) : value ? (
                "—"
              ) : (
                <Currency value={s.balance} />
              )}
            </div>
            <Button variant="payment" className="payment-action min-h-12">
              Review payment <ArrowRight size={18} />
            </Button>
          </form>
        </>
      ) : (
        valid && (
          <>
            {step === 5 && (
              <h3 className="flex gap-2">
                <ReceiptText size={18} />
                Demo receipt preview
              </h3>
            )}
            <PaymentReview
              student={s}
              amount={amount}
              method={method}
              reference={reference}
            />
            {step === 4 ? (
              <>
                <p>Demo only. This won’t record a payment.</p>
                <Button
                  variant="payment"
                  className="payment-action min-h-12"
                  disabled={busy}
                  onClick={() => {
                    if (timer.current !== undefined) return;
                    setBusy(true);
                    timer.current = window.setTimeout(() => {
                      setStep(5);
                      setBusy(false);
                    }, 550);
                  }}
                >
                  {busy ? "Simulating…" : "Simulate payment"}
                </Button>
              </>
            ) : (
              <Button
                variant="payment"
                className="payment-action min-h-12"
                onClick={() => clear(true)}
              >
                Collect next payment
              </Button>
            )}
          </>
        )
      )}
    </section>
  );
}
export default function Collect() {
  const { students } = useDemo();
  const [round, nextRound] = useState(0);
  const { get, change } = useFilters();
  const list = students.filter((s) => s.balance && matches(s, get("q")));
  const chosen = students.find((s) => s.balance && s.id === get("id"));
  const student = chosen ?? list[0];
  return (
    <>
      <PageHeader
        title="Collect Fees"
        subtitle={
          <span className={chosen ? "hidden" : "lg:hidden"}>
            Step 1 of 5 · Select a student
          </span>
        }
      />
      <div className="collection">
        <section className={"panel " + (chosen ? "hidden lg:block" : "")}>
          <div className="toolbar">
            <SearchInput
              value={get("q")}
              onChange={(q) => {
                change("q", q);
                change("id", "");
              }}
            />
          </div>
          <div className="student-list">
            <div className="list-head">
              <span>Student</span>
              <span>Batch</span>
              <span>Outstanding</span>
            </div>
            {list.map((s) => (
              <button
                key={s.id}
                aria-pressed={s === student}
                onClick={() => change("id", s.id)}
              >
                <Identity student={s} />
                <span>{s.batch}</span>
                <Currency value={s.balance} />
              </button>
            ))}
            {!list.length && (
              <Empty>No students with dues match your search.</Empty>
            )}
          </div>
        </section>
        {student && (
          <div className={chosen ? "" : "hidden lg:block"}>
            <Panel
              key={student.id + (chosen ? "chosen" : "auto") + round}
              student={student}
              clear={(reset) => {
                nextRound((n) => n + 1);
                change("id", "");
                if (reset) change("q", "");
                document.querySelector(".workspace")?.scrollTo(0, 0);
                window.scrollTo(0, 0);
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLInputElement>("input[type=search]")
                    ?.focus(),
                );
              }}
            />
          </div>
        )}
      </div>
    </>
  );
}
