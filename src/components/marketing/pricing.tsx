"use client";
import { useState } from "react";
import { Check, MessageCircle } from "lucide-react";
import { money } from "@/lib/demo";
import {
  plans,
  annualSavings,
  monthlyEquivalent,
  planLimit,
  quote,
  type Billing,
} from "@/lib/pricing";
import { enquiryLink } from "@/lib/enquiry";
import Demo, { GetStarted } from "./demo-link";

function Enquiry({ plan, students }: { plan?: string; students?: number }) {
  const href = enquiryLink(
    process.env.NEXT_PUBLIC_WHATSAPP_NUMBER,
    plan,
    students,
  );
  if (!href) return null;
  return (
    <a
      className="enquiry"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      <MessageCircle size={17} />
      {plan ? "Ask about " + plan + " on WhatsApp" : "Contact via WhatsApp"}
    </a>
  );
}

type SwitchProps = { billing: Billing; change: (b: Billing) => void };
function BillingSwitch({ billing, change }: SwitchProps) {
  return (
    <div className="switcher billing" role="group" aria-label="Billing period">
      {(["Monthly", "Yearly"] as const).map((b) => (
        <button key={b} aria-pressed={b === billing} onClick={() => change(b)}>
          {b}
        </button>
      ))}
    </div>
  );
}

function Calculator({ billing, change }: SwitchProps) {
  const [input, setInput] = useState("200");
  const result = quote(input, billing);
  const yearly = billing === "Yearly";
  return (
    <section className="calculator" aria-labelledby="calculator-title">
      <div className="calc-heading">
        <h3 id="calculator-title">Find the right plan for your institute.</h3>
        <BillingSwitch billing={billing} change={change} />
      </div>
      <div className="calc-body">
        <div className="calc-controls">
          <label htmlFor="students-input">Number of active students</label>
          <input
            id="students-input"
            inputMode="numeric"
            autoComplete="off"
            placeholder="Enter student count"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-invalid={!result}
            aria-describedby={result ? undefined : "count-error"}
          />
          {!result && (
            <p id="count-error" role="alert">
              Enter a positive whole number up to 15 digits.
            </p>
          )}
          <input
            type="range"
            aria-label="Select active students"
            min="1"
            max={planLimit + 1}
            value={Math.min(result?.count ?? 1, planLimit + 1)}
            aria-valuetext={
              result
                ? result.count + (result.count === 1 ? " student" : " students")
                : "Select a student count"
            }
            onChange={(e) => setInput(e.target.value)}
          />
          <div className="slider-scale">
            <span>1</span>
            <span>{planLimit}+</span>
          </div>
          <div
            className="quick-counts"
            role="group"
            aria-label="Quick student counts"
          >
            {[25, 100, 200, 500, 1000].map((n) => (
              <button
                key={n}
                aria-pressed={result?.count === n}
                onClick={() => setInput(String(n))}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className="estimate">
          <div role="status" aria-atomic="true">
            {!result ? (
              <p>Choose a student count to see a recommended plan.</p>
            ) : (
              <>
                <p>
                  Recommended for {result.count}{" "}
                  {result.count === 1 ? "student" : "students"}
                </p>
                <h4>{result.plan?.name ?? "Custom"} plan</h4>
                {!result.plan ? (
                  <p>Custom pricing for larger institutes.</p>
                ) : (
                  <>
                    <dl key={billing}>
                      <div className={!yearly ? "chosen-rate" : ""}>
                        <dt>Monthly subscription</dt>
                        <dd>{money(result.plan.monthlyPaise)}</dd>
                      </div>
                      <div className={yearly ? "chosen-rate" : ""}>
                        <dt>Annual subscription</dt>
                        <dd>{money(result.plan.annualPaise)}</dd>
                      </div>
                      {result.savings > 0 && (
                        <div className="saving">
                          <dt>Annual savings</dt>
                          <dd>{money(result.savings)}</dd>
                        </div>
                      )}
                      <div>
                        <dt>≈ Per student / month</dt>
                        <dd>{money(result.perStudent)}</dd>
                      </div>
                      <div>
                        <dt>≈ Per day</dt>
                        <dd>{money(result.perDay)}</dd>
                      </div>
                    </dl>
                    <p className="basis">
                      Estimates use {billing.toLowerCase()} billing and 30-day
                      months.
                    </p>
                  </>
                )}
              </>
            )}
          </div>
          {result && (
            <Enquiry
              plan={result.plan?.name ?? "Custom"}
              students={result.count}
            />
          )}
        </div>
      </div>
    </section>
  );
}

export default function Pricing() {
  const [billing, setBilling] = useState<Billing>("Monthly");
  const yearly = billing === "Yearly";
  return (
    <section id="pricing" tabIndex={-1} className="band prices">
      <div className="wrap">
        <h2>Planned launch prices</h2>
        <p className="intro">
          Subscriptions are coming soon. You can try the demo for free today.
        </p>
        <BillingSwitch billing={billing} change={setBilling} />
        <div className="plans">
          {plans.map((plan) => (
            <article
              key={plan.name}
              className={plan.recommended ? "recommended" : ""}
            >
              <h3>
                {plan.name}
                {plan.recommended && <span>Recommended</span>}
              </h3>
              <div className="plan-price" key={billing}>
                <div className="price">
                  <strong>
                    {money(yearly ? plan.annualPaise : plan.monthlyPaise)}
                  </strong>
                  {yearly ? "/year" : "/month"}
                </div>
                <p>
                  {!plan.annualPaise
                    ? "Free at launch"
                    : yearly
                      ? "≈ " +
                        money(monthlyEquivalent(plan)) +
                        "/month, billed yearly"
                      : "or " + money(plan.annualPaise) + "/year"}
                </p>
                {yearly && plan.annualPaise > 0 && (
                  <p className="saving">
                    Save {money(annualSavings(plan))} a year
                  </p>
                )}
              </div>
              <ul>
                {[
                  "Up to " + plan.students + " active students",
                  plan.accounts,
                  ...plan.benefits,
                ].map((item) => (
                  <li key={item}>
                    <Check size={17} />
                    {item}
                  </li>
                ))}
              </ul>
              {plan.name === "Free" && <GetStarted />}
              <Demo>Try Live Demo</Demo>
              <Enquiry plan={plan.name} />
            </article>
          ))}
        </div>
        <p className="custom">
          <strong>More than {planLimit} students?</strong> Custom plans will be
          available.
        </p>
        <Calculator billing={billing} change={setBilling} />
        <Enquiry />
      </div>
    </section>
  );
}
