"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Clock,
  Info,
  Layers,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
} from "lucide-react";
import { browserClient } from "@/lib/supabase";
import {
  fetchFeesFoundation,
  type FeeCategoryFrequency,
  type FeeError,
  type FeeRuleScope,
  type FeesFoundationData,
  type PlanUsage,
} from "@/lib/fees-api";
import {
  formatBpsToPercent,
  formatIstDate,
  formatIstTimestamp,
  formatPaiseToINR,
  todayInKolkata,
} from "@/lib/money";
import "./fees-integration.css";

type Props = {
  institute: { id: string; name: string; admin: boolean };
  onBackToDashboard?: () => void;
  onRevalidate?: () => void;
};

type LoadState =
  | { status: "loading" }
  | { status: "error"; error: FeeError }
  | { status: "ready"; data: FeesFoundationData };

const PLAN_LABELS: Record<PlanUsage["plan"], string> = {
  free: "Free",
  starter: "Starter",
  growth: "Growth",
};

const INTERVAL_LABELS: Record<PlanUsage["interval"], string> = {
  free: "Free",
  monthly: "Monthly",
  yearly: "Yearly",
};

const STATUS_BADGE: Record<
  PlanUsage["status"],
  { label: string; tone: "ok" | "warn" | "danger" | "info" }
> = {
  active: { label: "Active", tone: "ok" },
  expired: { label: "Expired (read-only)", tone: "danger" },
  scheduled: { label: "Scheduled", tone: "info" },
  suspended: { label: "Suspended (read-only)", tone: "danger" },
};

const FREQ_LABELS: Record<FeeCategoryFrequency, string> = {
  monthly: "Monthly",
  one_time: "One-time",
  occasional: "Occasional",
};

const GEN_MODE_LABELS = {
  manual: "Manual (Admin confirms)",
  automatic: "Automatic (not yet active)",
} as const;

const CYCLE_LABELS = {
  calendar_month: "Calendar month",
  anniversary: "Admission anniversary",
} as const;

const FIRST_MONTH_LABELS = {
  full: "Full first month",
  pro_rata: "Pro-rata",
  next_month: "Start next month",
} as const;

const SCOPE_LABELS: Record<FeeRuleScope, string> = {
  student: "Student agreement",
  batch: "Batch override",
  class: "Class default",
};

function shortRef(id: string | null): string {
  if (!id) return "—";
  return id.slice(0, 8);
}

export default function FeesFoundation({
  institute,
  onBackToDashboard,
  onRevalidate,
}: Props) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [refreshTick, setRefreshTick] = useState(0);
  const requestSeq = useRef(0);
  const autoRevalidated = useRef(false);
  const revalidateRef = useRef(onRevalidate);
  const todayIst = todayInKolkata();

  useEffect(() => {
    revalidateRef.current = onRevalidate;
  }, [onRevalidate]);

  useEffect(() => {
    const controller = new AbortController();
    const seq = ++requestSeq.current;

    const db = browserClient();
    if (!db) {
      queueMicrotask(() => {
        if (controller.signal.aborted || seq !== requestSeq.current) return;
        setState({
          status: "error",
          error: {
            kind: "unknown",
            message: "Account service isn’t configured for this build.",
          },
        });
      });
      return () => {
        controller.abort();
      };
    }

    void fetchFeesFoundation(db, institute.id, controller.signal).then(
      (res) => {
        if (controller.signal.aborted || seq !== requestSeq.current) return;
        if (!res.ok) {
          setState({ status: "error", error: res.error });
          // Automatically re-verify session/membership once on invalid auth or
          // denied authorization without risking a re-render refetch loop.
          if (
            (res.error.kind === "auth_invalid" ||
              res.error.kind === "permission_denied") &&
            !autoRevalidated.current &&
            revalidateRef.current
          ) {
            autoRevalidated.current = true;
            revalidateRef.current();
          }
          return;
        }
        autoRevalidated.current = false;
        setState({ status: "ready", data: res.data });
      },
    );

    return () => {
      controller.abort();
    };
  }, [institute.id, refreshTick]);

  function reload() {
    setState({ status: "loading" });
    setRefreshTick((n) => n + 1);
  }

  const roleLabel = institute.admin ? "Institute Admin" : "Accountant";

  const categoryNameByCode = new Map<string, string>();
  if (state.status === "ready") {
    for (const c of state.data.config.categories) {
      categoryNameByCode.set(c.code, c.name);
    }
  }

  return (
    <div className="fi-wrap" data-testid="fees-foundation">
      <div className="fi-head">
        <div>
          <p className="fi-head-sub">
            {institute.name} · Read-only fee configuration and subscription
            access preview
          </p>
        </div>
        <div className="fi-head-actions">
          <span className="fi-badge fi-badge--info">Read-only preview</span>
          <button
            type="button"
            className="fi-btn"
            disabled={state.status === "loading"}
            onClick={reload}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      <div className="fi-banner fi-banner--info" role="note">
        <Info size={18} aria-hidden="true" />
        <span>
          This is the read-only financial configuration foundation (Phase
          06C.1A). Editing fee rules, monthly fee generation, payment
          collection, receipts, and WhatsApp reminders aren’t enabled yet.
        </span>
      </div>

      {state.status === "loading" && (
        <section className="panel" role="status" aria-live="polite">
          <p className="fi-note">Loading fee configuration…</p>
        </section>
      )}

      {state.status === "error" && (
        <section className="panel fi-error-box" role="alert">
          <div
            className="fi-banner fi-banner--danger"
            style={{ width: "100%" }}
          >
            <AlertCircle size={18} aria-hidden="true" />
            <span>{state.error.message}</span>
          </div>
          <div className="fi-head-actions">
            {(state.error.kind === "permission_denied" ||
              state.error.kind === "auth_invalid") &&
            onRevalidate ? (
              <button type="button" className="fi-btn" onClick={onRevalidate}>
                <ShieldCheck size={15} aria-hidden="true" />
                Re-verify access
              </button>
            ) : (
              <button type="button" className="fi-btn" onClick={reload}>
                <RefreshCw size={15} aria-hidden="true" />
                Try again
              </button>
            )}
            {onBackToDashboard && (
              <button
                type="button"
                className="link"
                onClick={onBackToDashboard}
              >
                Back to dashboard
              </button>
            )}
          </div>
        </section>
      )}

      {state.status === "ready" && (
        <>
          {/* Subscription & Access */}
          <section className="panel fi-card" aria-labelledby="fi-plan-heading">
            <div className="fi-card-head">
              <h2 id="fi-plan-heading">
                <ShieldCheck size={18} aria-hidden="true" />
                Subscription &amp; access
              </h2>
              {state.data.usage ? (
                <span
                  className={`fi-badge fi-badge--${STATUS_BADGE[state.data.usage.status].tone}`}
                >
                  {STATUS_BADGE[state.data.usage.status].label}
                </span>
              ) : (
                <span className="fi-badge fi-badge--muted">Unavailable</span>
              )}
            </div>

            {state.data.usage ? (
              <>
                {state.data.usage.status !== "active" && (
                  <div className="fi-banner fi-banner--warn" role="status">
                    <AlertCircle size={18} aria-hidden="true" />
                    <span>
                      Your subscription is currently{" "}
                      <strong>{state.data.usage.status}</strong>. Read-only
                      access remains available.
                      {state.data.usage.expires
                        ? ` Term end: ${formatIstTimestamp(state.data.usage.expires)} (IST).`
                        : ""}
                    </span>
                  </div>
                )}

                <dl className="fi-meta-grid">
                  <div className="fi-meta-item">
                    <dt>Plan</dt>
                    <dd>{PLAN_LABELS[state.data.usage.plan]}</dd>
                  </div>
                  <div className="fi-meta-item">
                    <dt>Billing interval</dt>
                    <dd>{INTERVAL_LABELS[state.data.usage.interval]}</dd>
                  </div>
                  <div className="fi-meta-item">
                    <dt>Term expiry (IST)</dt>
                    <dd>
                      {state.data.usage.expires
                        ? formatIstTimestamp(state.data.usage.expires)
                        : "No expiry"}
                    </dd>
                  </div>
                  <div className="fi-meta-item">
                    <dt>Your access</dt>
                    <dd>{roleLabel}</dd>
                  </div>
                </dl>

                <div className="fi-usage-bar">
                  <div className="fi-usage-row">
                    <span>Active students</span>
                    <strong>
                      {state.data.usage.students} /{" "}
                      {state.data.usage.student_limit}
                    </strong>
                  </div>
                  <progress
                    aria-label="Active students capacity"
                    max={state.data.usage.student_limit || 1}
                    value={state.data.usage.students}
                  />
                </div>
              </>
            ) : (
              <div className="fi-empty">
                <strong>Subscription usage unavailable</strong>
                {state.data.usageError?.message ??
                  "Plan usage couldn’t be loaded right now."}
              </div>
            )}

            {!institute.admin && (
              <p className="fi-note">
                You are signed in as an Accountant. Fee configuration is
                read-only; operational rule notes are hidden in this view.
              </p>
            )}
          </section>

          <div className="fi-grid fi-grid--two">
            {/* Billing Settings */}
            <section
              className="panel fi-card"
              aria-labelledby="fi-billing-heading"
            >
              <div className="fi-card-head">
                <h2 id="fi-billing-heading">
                  <SlidersHorizontal size={18} aria-hidden="true" />
                  Billing settings
                </h2>
                {state.data.config.billing_settings ? (
                  <span className="fi-badge fi-badge--muted">
                    v{state.data.config.billing_settings.version}
                  </span>
                ) : (
                  <span className="fi-badge fi-badge--muted">
                    Not configured
                  </span>
                )}
              </div>

              {state.data.config.billing_settings ? (
                <dl className="fi-meta-grid">
                  <div className="fi-meta-item">
                    <dt>Fee generation</dt>
                    <dd>
                      {
                        GEN_MODE_LABELS[
                          state.data.config.billing_settings.generation_mode
                        ]
                      }
                    </dd>
                  </div>
                  <div className="fi-meta-item">
                    <dt>Billing cycle</dt>
                    <dd>
                      {
                        CYCLE_LABELS[
                          state.data.config.billing_settings.billing_cycle
                        ]
                      }
                    </dd>
                  </div>
                  <div className="fi-meta-item">
                    <dt>First-month rule</dt>
                    <dd>
                      {
                        FIRST_MONTH_LABELS[
                          state.data.config.billing_settings.first_month_mode
                        ]
                      }
                    </dd>
                  </div>
                  <div className="fi-meta-item">
                    <dt>Free last joining days</dt>
                    <dd>
                      {state.data.config.billing_settings.free_last_n_days === 0
                        ? "None"
                        : `Last ${state.data.config.billing_settings.free_last_n_days} days`}
                    </dd>
                  </div>
                  <div className="fi-meta-item">
                    <dt>Monthly due day</dt>
                    <dd>
                      Day {state.data.config.billing_settings.due_day} of month
                    </dd>
                  </div>
                  <div className="fi-meta-item">
                    <dt>Advance discount</dt>
                    <dd>
                      {state.data.config.billing_settings
                        .advance_discount_min_months === 0 ||
                      state.data.config.billing_settings
                        .advance_discount_bps === 0
                        ? "Off"
                        : `${formatBpsToPercent(state.data.config.billing_settings.advance_discount_bps)} (${state.data.config.billing_settings.advance_discount_min_months}+ months)`}
                    </dd>
                  </div>
                </dl>
              ) : (
                <div className="fi-empty">
                  <strong>No billing settings saved yet</strong>
                  Billing cycle, due day, and joining rules haven’t been
                  configured for this institute.
                </div>
              )}
            </section>

            {/* Late-Fee Policy */}
            <section
              className="panel fi-card"
              aria-labelledby="fi-late-heading"
            >
              <div className="fi-card-head">
                <h2 id="fi-late-heading">
                  <Clock size={18} aria-hidden="true" />
                  Latest saved late-fee policy
                </h2>
                {state.data.config.late_fee_policy ? (
                  <span
                    className={`fi-badge ${
                      state.data.config.late_fee_policy.effective_from >
                      todayIst
                        ? "fi-badge--info"
                        : state.data.config.late_fee_policy.enabled
                          ? "fi-badge--warn"
                          : "fi-badge--muted"
                    }`}
                  >
                    {state.data.config.late_fee_policy.effective_from > todayIst
                      ? `Scheduled · v${state.data.config.late_fee_policy.policy_version}`
                      : state.data.config.late_fee_policy.enabled
                        ? `Applicable · v${state.data.config.late_fee_policy.policy_version}`
                        : `Off · v${state.data.config.late_fee_policy.policy_version}`}
                  </span>
                ) : (
                  <span className="fi-badge fi-badge--muted">
                    Off (default)
                  </span>
                )}
              </div>

              {state.data.config.late_fee_policy ? (
                <>
                  {state.data.config.late_fee_policy.effective_from >
                    todayIst && (
                    <p className="fi-note">
                      Latest saved policy is scheduled for{" "}
                      <strong>
                        {formatIstDate(
                          state.data.config.late_fee_policy.effective_from,
                        )}
                      </strong>{" "}
                      (IST) and is not yet applicable today.
                    </p>
                  )}
                  <dl className="fi-meta-grid">
                    <div className="fi-meta-item">
                      <dt>Status</dt>
                      <dd>
                        {state.data.config.late_fee_policy.enabled
                          ? "Enabled"
                          : "Disabled"}
                      </dd>
                    </div>
                    <div className="fi-meta-item">
                      <dt>Mode</dt>
                      <dd>
                        {state.data.config.late_fee_policy.mode === "fixed"
                          ? "Fixed fee"
                          : "Daily fee"}
                      </dd>
                    </div>
                    <div className="fi-meta-item">
                      <dt>Amount</dt>
                      <dd>
                        {formatPaiseToINR(
                          state.data.config.late_fee_policy.amount_paise,
                        )}
                        {state.data.config.late_fee_policy.mode === "daily"
                          ? " / day"
                          : ""}
                      </dd>
                    </div>
                    <div className="fi-meta-item">
                      <dt>Max cap</dt>
                      <dd>
                        {state.data.config.late_fee_policy.max_cap_paise === 0
                          ? "No cap"
                          : formatPaiseToINR(
                              state.data.config.late_fee_policy.max_cap_paise,
                            )}
                      </dd>
                    </div>
                    <div className="fi-meta-item">
                      <dt>Due day &amp; grace</dt>
                      <dd>
                        Day {state.data.config.late_fee_policy.due_day} ·{" "}
                        {state.data.config.late_fee_policy.grace_days}d grace
                      </dd>
                    </div>
                    <div className="fi-meta-item">
                      <dt>Partial balance</dt>
                      <dd>
                        {state.data.config.late_fee_policy
                          .apply_on_partial_balance
                          ? "Applies"
                          : "Skipped"}
                      </dd>
                    </div>
                    <div className="fi-meta-item">
                      <dt>Effective from (IST)</dt>
                      <dd>
                        {formatIstDate(
                          state.data.config.late_fee_policy.effective_from,
                        )}
                      </dd>
                    </div>
                  </dl>
                </>
              ) : (
                <div className="fi-empty">
                  <strong>Late fees are off by default</strong>
                  No late-fee policy has been configured for this institute yet.
                </div>
              )}
            </section>
          </div>

          {/* Fee Categories */}
          <section
            className="panel fi-card"
            aria-labelledby="fi-categories-heading"
          >
            <div className="fi-card-head">
              <h2 id="fi-categories-heading">
                <Tag size={18} aria-hidden="true" />
                Fee categories
              </h2>
              <span className="fi-badge fi-badge--muted">
                {state.data.config.categories.length}
              </span>
            </div>

            {state.data.config.categories.length > 0 ? (
              <ul className="fi-list">
                {state.data.config.categories.map((cat) => (
                  <li key={cat.code} className="fi-list-item">
                    <div className="fi-list-main">
                      <strong>{cat.name}</strong>
                      <span>
                        {FREQ_LABELS[cat.frequency]} · Code: {cat.code}
                      </span>
                    </div>
                    <div className="fi-list-side">
                      <span className="fi-badge fi-badge--muted">
                        {cat.is_custom ? "Custom" : "Built-in"}
                      </span>
                      <span
                        className={`fi-badge ${cat.status === "active" ? "fi-badge--ok" : "fi-badge--muted"}`}
                      >
                        {cat.status === "active" ? "Active" : "Archived"}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="fi-empty">
                <strong>No fee categories configured yet</strong>
                Categories such as tuition and registration appear here once
                configured.
              </div>
            )}
          </section>

          {/* Effective-Dated Fee Rules */}
          <section className="panel fi-card" aria-labelledby="fi-rules-heading">
            <div className="fi-card-head">
              <h2 id="fi-rules-heading">
                <Layers size={18} aria-hidden="true" />
                Effective-dated fee rules
              </h2>
              <span className="fi-badge fi-badge--muted">
                {state.data.config.active_rules.length} active
              </span>
            </div>

            <p className="fi-note">
              Resolution order: Student rule → Batch rule → Batch monthly
              default (tuition only) → Class rule → Class monthly default
              (tuition only). Explicit ₹0 rules differ from missing fee
              configuration. Dates use Asia/Kolkata; target display names are
              planned for Phase 06C.1C.
            </p>

            {state.data.config.active_rules.length > 0 ? (
              <>
                <div className="fi-table-wrap">
                  <table className="fi-table">
                    <thead>
                      <tr>
                        <th scope="col">Category</th>
                        <th scope="col">Scope</th>
                        <th scope="col">Effective from</th>
                        <th scope="col" className="fi-num">
                          Amount
                        </th>
                        <th scope="col">Status</th>
                        {institute.admin && <th scope="col">Note</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {state.data.config.active_rules.map((rule) => {
                        const targetId =
                          rule.student_id ?? rule.batch_id ?? rule.class_id;
                        return (
                          <tr key={rule.id}>
                            <td>
                              <strong>
                                {categoryNameByCode.get(rule.category_code) ??
                                  rule.category_code}
                              </strong>
                            </td>
                            <td>
                              {SCOPE_LABELS[rule.scope]}
                              {targetId ? (
                                <span
                                  className="fi-note"
                                  style={{ display: "block" }}
                                  title={targetId}
                                >
                                  Ref: {shortRef(targetId)}
                                </span>
                              ) : null}
                            </td>
                            <td>{formatIstDate(rule.effective_from)}</td>
                            <td className="fi-num">
                              <span className="fi-amount">
                                {formatPaiseToINR(rule.amount_paise)}
                              </span>
                              {rule.amount_paise === 0 && (
                                <span
                                  className="fi-badge fi-badge--info"
                                  style={{ marginLeft: 6 }}
                                >
                                  Explicit ₹0
                                </span>
                              )}
                            </td>
                            <td>
                              <span
                                className={`fi-badge ${
                                  rule.status === "retired"
                                    ? "fi-badge--muted"
                                    : rule.effective_from > todayIst
                                      ? "fi-badge--info"
                                      : "fi-badge--ok"
                                }`}
                              >
                                {rule.status === "retired"
                                  ? `Retired · v${rule.version}`
                                  : rule.effective_from > todayIst
                                    ? `Scheduled · v${rule.version}`
                                    : `Applicable · v${rule.version}`}
                              </span>
                            </td>
                            {institute.admin && <td>{rule.note ?? "—"}</td>}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="fi-mobile-rules">
                  {state.data.config.active_rules.map((rule) => {
                    const targetId =
                      rule.student_id ?? rule.batch_id ?? rule.class_id;
                    return (
                      <article key={rule.id} className="fi-list-item">
                        <div className="fi-list-main">
                          <strong>
                            {categoryNameByCode.get(rule.category_code) ??
                              rule.category_code}
                          </strong>
                          <span>
                            {SCOPE_LABELS[rule.scope]}
                            {targetId ? ` · Ref: ${shortRef(targetId)}` : ""}
                          </span>
                          <span>
                            {rule.status === "retired"
                              ? `Retired${rule.retired_on ? ` ${formatIstDate(rule.retired_on)}` : ""}`
                              : rule.effective_from > todayIst
                                ? `Scheduled ${formatIstDate(rule.effective_from)}`
                                : `Effective ${formatIstDate(rule.effective_from)}`}{" "}
                            · v{rule.version}
                          </span>
                          {institute.admin && rule.note && (
                            <span>Note: {rule.note}</span>
                          )}
                        </div>
                        <div className="fi-list-side">
                          <span className="fi-amount">
                            {formatPaiseToINR(rule.amount_paise)}
                          </span>
                          {rule.amount_paise === 0 && (
                            <span className="fi-badge fi-badge--info">
                              Explicit ₹0
                            </span>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="fi-empty">
                <strong>No active fee rules yet</strong>
                Effective-dated class, batch, and student fee rules will appear
                here once configured.
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
