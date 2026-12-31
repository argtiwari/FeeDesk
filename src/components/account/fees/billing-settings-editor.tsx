"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  billingSource,
  billingFieldChanged,
  discountIsOff,
  buildBillingPayload,
  cycles,
  firstMonths,
  type BillingDraft,
  type BillingSource,
  type BillingPayload,
} from "../../../lib/billing-form";
import type { BillingSettings } from "../../../lib/fees-api";
import "./billing-settings-editor.css";

type Outcome = "preview" | "rejected" | "uncertain" | "stale";
type Props = {
  instituteId: string;
  settings: BillingSettings | null | undefined;
  onCancel: () => void;
  onPreview: (payload: BillingPayload) => Promise<Outcome>;
};

const labels = {
  cycle: "Billing cycle",
  first: "First month",
  freeDays: "Free joining days",
  dueDay: "Payment due day",
  months: "Minimum months",
  percent: "Discount (%)",
};
type Field = keyof BillingDraft;
const fields = Object.keys(labels) as Field[];
function display(key: Field, value: string) {
  if (key === "cycle") return cycles[value as keyof typeof cycles];
  if (key === "first") return firstMonths[value as keyof typeof firstMonths];
  return key === "percent" ? value + "%" : value;
}

export function BillingSettingsEditor(props: Props) {
  return <InstituteEditor key={props.instituteId} {...props} />;
}

// Only a new institute or an explicit close ends this editing session.
// undefined is loading, null settings represent verified unsaved defaults.
function InstituteEditor({
  instituteId,
  settings,
  onCancel,
  onPreview,
}: Props) {
  const current =
    settings === undefined ? undefined : billingSource(instituteId, settings);
  const [source, setSource] = useState(current);
  if (!source && current) setSource(current);
  if (!source)
    return current === undefined ? (
      <p role="status">Loading billing settings…</p>
    ) : (
      <p role="alert">
        Billing settings could not be verified. Reload before editing.
      </p>
    );

  return (
    <Editor
      source={source}
      current={current}
      onCancel={onCancel}
      onPreview={onPreview}
    />
  );
}

function Editor({
  source,
  current,
  onCancel,
  onPreview,
}: Pick<Props, "onCancel" | "onPreview"> & {
  source: BillingSource;
  current: BillingSource | null | undefined;
}) {
  const [draft, setDraft] = useState(source.original);
  const [phase, setPhase] = useState<"edit" | "review" | "pending" | Outcome>(
    "edit",
  );
  const [validate, setValidate] = useState(false);
  const busy = useRef(false);
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  // Once a conflict has been observed, an older response must not unlock the draft.
  const [stale, setStale] = useState(false);
  const differs =
    current &&
    (current.version !== source.version ||
      current.generation !== source.generation ||
      fields.some((k) => current.original[k] !== source.original[k]));
  if (differs && !stale) setStale(true);
  const blocked = stale || !current;
  const result = buildBillingPayload(source, draft);
  const changed = fields.filter((k) =>
    billingFieldChanged(k, source.original, draft),
  );
  const dirty = changed.length > 0;
  const locked = phase === "pending" || phase === "uncertain";
  const reviewing = phase === "review" || locked;
  const errors = validate && !result.ok ? result.errors : {};
  const anniversary = draft.cycle === "anniversary";
  useEffect(() => {
    if (!dirty && !locked) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, locked]);
  useEffect(() => {
    if (phase !== "edit") heading.current?.focus();
  }, [phase]);

  function change(key: Field, value: string) {
    setPhase("edit");
    setDraft({ ...draft, [key]: value });
  }

  function cancel() {
    if (
      phase === "pending" ||
      (dirty && !window.confirm("Discard your billing changes?"))
    )
      return;
    setDraft(source.original);
    setPhase("edit");
    setValidate(false);
    onCancel();
  }

  async function confirm() {
    if (blocked || phase !== "review" || busy.current || !result.ok) return;
    busy.current = true;
    setPhase("pending");
    try {
      const outcome = await onPreview(result.payload);
      if (outcome === "stale") {
        setStale(true);
        setPhase("edit");
        heading.current?.focus();
        return;
      }
      setPhase(
        outcome === "preview" || outcome === "rejected" ? outcome : "uncertain",
      );
    } catch {
      setPhase("uncertain");
    } finally {
      busy.current = false;
    }
  }

  function field(key: Field, hint: string, options?: Record<string, string>) {
    const name = id + key;
    const props = {
      id: name,
      value: draft[key],
      "aria-invalid": !!errors[key],
      "aria-describedby": name + "-help",
    };
    return (
      <div>
        <label htmlFor={name}>{labels[key]}</label>
        {options ? (
          <select {...props} onChange={(e) => change(key, e.target.value)}>
            {Object.entries(options).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ) : (
          <input
            {...props}
            autoComplete="off"
            inputMode={key === "percent" ? "decimal" : "numeric"}
            onChange={(e) => change(key, e.target.value)}
          />
        )}
        <div id={name + "-help"}>
          {errors[key] && <strong className="be-error">{errors[key]}</strong>}
          <small>
            {options && (
              <strong className="be-selection">{options[draft[key]]}</strong>
            )}
            {hint}
          </small>
        </div>
      </div>
    );
  }

  return (
    <form
      className="billing-editor"
      ref={form}
      aria-labelledby={id}
      onSubmit={(e) => {
        e.preventDefault();
        if (blocked || reviewing) return;
        setValidate(true);
        if (!result.ok) {
          requestAnimationFrame(() =>
            form.current
              ?.querySelector<HTMLElement>('[aria-invalid="true"]')
              ?.focus(),
          );
          return;
        }
        if (dirty || source.version === null) setPhase("review");
      }}
    >
      <header>
        <span>
          {source.version === null
            ? "Unsaved defaults"
            : "Based on saved settings"}
        </span>
        <h2 id={id} tabIndex={-1} ref={heading}>
          {reviewing ? "Review billing changes" : "Billing settings"}
        </h2>
        <p>Preview only. Changes here won’t update your institute.</p>
      </header>
      {current === undefined && (
        <p role="status">
          Rechecking billing settings. Your draft is kept. Review and
          confirmation are paused.
        </p>
      )}
      {current === null && (
        <p role="alert">
          Billing settings could not be verified. Your draft is kept. Review and
          confirmation are paused.
        </p>
      )}
      {stale && (
        <p role="alert">
          Settings changed while you were editing. Cancel and reopen to review
          the latest settings.
        </p>
      )}
      {phase === "pending" && <p role="status">Checking preview…</p>}
      {phase === "preview" && (
        <p role="status">Preview complete. No changes were saved.</p>
      )}
      {phase === "rejected" && (
        <p role="alert">Preview failed. Review your changes and try again.</p>
      )}
      {phase === "uncertain" && (
        <p role="alert">
          Preview outcome unknown. Another submission is blocked.
        </p>
      )}
      {reviewing ? (
        <dl>
          <div>
            <dt>Generation</dt>
            <dd>
              {source.generation === "automatic"
                ? "Automatic (scheduling unavailable)"
                : "Manual"}
            </dd>
          </div>
          {(source.version === null ? fields : changed).map((k) => (
            <div key={k}>
              <dt>{labels[k]}</dt>
              <dd>
                {source.version !== null && (
                  <>{display(k, source.original[k])} → </>
                )}
                <b>{display(k, draft[k])}</b>
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <>
          {Object.keys(errors).length > 0 && (
            <p role="alert">Check the highlighted fields before continuing.</p>
          )}
          <fieldset disabled={stale}>
            <legend>Billing schedule</legend>
            <p>
              <b>
                {source.generation === "manual"
                  ? "Manual generation"
                  : "Automatic selected"}
              </b>{" "}
              · Automatic scheduling is unavailable. Fees must be generated
              manually.
            </p>
            <div className="be-grid">
              {field(
                "cycle",
                anniversary
                  ? "Use each student’s admission day, or the last day of shorter months."
                  : "Use the same due day each month for everyone.",
                cycles,
              )}
              {field(
                "dueDay",
                anniversary
                  ? "Kept for calendar billing. Anniversary billing uses the admission day."
                  : "Day of the month, from 1 to 28.",
              )}
              {field(
                "first",
                draft.first === "pro_rata"
                  ? "Charge only for the days from admission to month-end."
                  : draft.first === "full"
                    ? "Charge the full fee even if a student joins mid-month."
                    : "Skip the joining month and start billing next month.",
                firstMonths,
              )}
              {field(
                "freeDays",
                "Enter 0–28. For example, 3 makes the joining month free for students starting in its last 3 days. Use 0 to switch off.",
              )}
            </div>
          </fieldset>
          <fieldset disabled={stale}>
            <legend>Advance discount</legend>
            <p>
              For eligible future tuition months paid in full. Set both values
              to 0 to switch off.
            </p>
            {(source.original.months === "0") !==
              (source.original.percent === "0") && (
              <p className="be-warning">
                Your saved discount is incomplete. Keep it unchanged, complete
                both values or turn it off.
              </p>
            )}
            <div className="be-grid">
              {field("months", "Up to 24 future months.")}
              {field("percent", "Up to 100%, e.g. 2.5.")}
            </div>
            <button
              type="button"
              className="be-link"
              disabled={discountIsOff(draft)}
              onClick={() => {
                setPhase("edit");
                setDraft({ ...draft, months: "0", percent: "0" });
              }}
            >
              Turn off discount
            </button>
          </fieldset>
        </>
      )}
      <footer>
        <button type="button" disabled={phase === "pending"} onClick={cancel}>
          Cancel
        </button>
        {phase === "review" && (
          <button
            type="button"
            onClick={() => {
              setPhase("edit");
              heading.current?.focus();
            }}
          >
            Back to edit
          </button>
        )}
        {reviewing ? (
          <button
            key="confirm"
            type="button"
            className="be-primary"
            aria-disabled={blocked || locked}
            disabled={locked || stale}
            onClick={confirm}
          >
            Confirm preview
          </button>
        ) : (
          <button
            key="review"
            className="be-primary"
            aria-disabled={blocked || (!dirty && source.version !== null)}
            disabled={stale || (!dirty && source.version !== null)}
          >
            Review &amp; save
          </button>
        )}
      </footer>
    </form>
  );
}
