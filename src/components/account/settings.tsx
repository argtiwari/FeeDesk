import { useState, useEffect, type FormEvent } from "react";
import {
  UserRound,
  Building2,
  Palette,
  ChartPie,
  ShieldCheck,
  ChevronRight,
  ArrowLeft,
  Pencil,
  LogOut,
} from "lucide-react";
import { browserClient, type Workspace } from "@/lib/supabase";
import { invalidateFinancialSession } from "@/lib/request-keys";
import { regions, instituteTypes } from "@/lib/institute-options";
import Branding, { type useLogo } from "./branding";
import Passwords from "./passwords";
import "./settings.css";

const sections = [
  {
    name: "My Profile",
    icon: UserRound,
    description: "Personal details and contact information",
  },
  {
    name: "Institute Details",
    icon: Building2,
    description: "Contact, address and authorized signatory",
  },
  { name: "Branding", icon: Palette, description: "Institute logo" },
  {
    name: "Plan & Usage",
    icon: ChartPie,
    description: "Subscription and account limits",
  },
  {
    name: "Security",
    icon: ShieldCheck,
    description: "Password and signed-in devices",
  },
];
type Props = {
  office: Workspace["offices"][number];
  name: string;
  role: string;
  userId: string;
  email: string;
  setName: (value: string) => void;
  rename: (value: string) => void;
  dirty: boolean;
  mark: (v: boolean) => void;
  logo: ReturnType<typeof useLogo>;
};
type Field = {
  key: string;
  label: string;
  type?: string;
  max?: number;
  options?: string[];
  required?: boolean;
  pattern?: string;
};
const phone = { type: "tel", max: 10, pattern: "[6-9][0-9]{9}" };
const profileFields: Field[] = [
  { key: "display_name", label: "Full name", required: true, max: 100 },
  { key: "mobile", label: "Mobile number", required: true, ...phone },
];
const officeFields: Field[] = [
  { key: "name", label: "Institute name", required: true, max: 150 },
  { key: "institute_type", label: "Institute type", options: instituteTypes },
  { key: "official_phone", label: "Official contact number", ...phone },
  { key: "official_email", label: "Official email", type: "email", max: 254 },
  { key: "address", label: "Complete address", max: 400 },
  { key: "region", label: "State / Union Territory", options: regions },
  { key: "city", label: "City", max: 100 },
  { key: "pin", label: "PIN code", pattern: "[1-9][0-9]{5}", max: 6 },
  { key: "signatory_name", label: "Authorized signatory name", max: 100 },
  { key: "designation", label: "Designation", max: 100 },
];
type Values = Record<string, string | null>;
function Details({ profile, info }: { profile: boolean; info: Props }) {
  const fields = profile ? profileFields : officeFields;
  const id = profile ? info.userId : info.office.id;
  const table = profile ? "profiles" : "institutes";
  const columns = fields.map((f) => f.key).join(",");
  const [values, set] = useState<Values>();
  const [editing, edit] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [message, say] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void browserClient()!
      .from(table)
      .select(columns)
      .eq("id", id)
      .abortSignal(signal)
      .single()
      .then(({ data, error }) => {
        if (signal.aborted) return;
        if (error) return fail("Couldn’t load these details.");
        set(data as unknown as Values);
      });
    return () => controller.abort();
  }, [table, columns, id, attempt]);
  if (!values)
    return error ? (
      <p role="alert">
        {error}{" "}
        <button
          className="link"
          onClick={() => {
            fail("");
            retry(attempt + 1);
          }}
        >
          Try again
        </button>
      </p>
    ) : (
      <p role="status">Loading details…</p>
    );
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const patch: Values = {};
    for (const f of fields) {
      const value = String(form.get(f.key) ?? "").trim();
      if (f.required && !value)
        return fail("Enter your " + f.label.toLowerCase() + ".");
      if (value !== (values?.[f.key] ?? "")) patch[f.key] = value || null;
    }
    wait(true);
    fail("");
    try {
      if (Object.keys(patch).length) {
        const { data, error } = await browserClient()!
          .from(table)
          .update(patch)
          .eq("id", id)
          .select(columns)
          .single();
        if (error || !data) throw Error();
        const saved = data as unknown as Values;
        set(saved);
        if (profile) info.setName(saved.display_name!);
        else info.rename(saved.name!);
      }
      info.mark(false);
      edit(false);
      say("Changes saved.");
    } catch {
      fail(
        "Couldn’t save changes. Check your details and permissions, then try again.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <form method="post" onSubmit={save} onChange={() => info.mark(true)}>
      <fieldset disabled={busy} className="detail-grid">
        {fields.map((f) => {
          const value = values[f.key] ?? "";
          return (
            <label key={f.key} className={f.key === "address" ? "wide" : ""}>
              {f.label}
              {!editing ? (
                <span>{value || "Not set"}</span>
              ) : f.options ? (
                <select name={f.key} defaultValue={value}>
                  <option value="">Select</option>
                  {[
                    ...(!value || f.options.includes(value) ? [] : [value]),
                    ...f.options,
                  ].map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : f.key === "address" ? (
                <textarea
                  rows={3}
                  name={f.key}
                  maxLength={f.max}
                  defaultValue={value}
                />
              ) : (
                <input
                  name={f.key}
                  required={f.required}
                  type={f.type ?? "text"}
                  pattern={f.pattern}
                  title={
                    f.type === "tel"
                      ? "Enter a 10-digit Indian mobile number without +91"
                      : f.key === "pin"
                        ? "Enter a six-digit PIN code"
                        : undefined
                  }
                  inputMode={f.pattern ? "numeric" : undefined}
                  maxLength={f.max}
                  defaultValue={value}
                />
              )}
            </label>
          );
        })}
        {profile && (
          <>
            <label>
              {info.email ? "Verified email" : "Email"}
              <span>{info.email || "Not verified"}</span>
            </label>
            <label>
              Current role<span>{info.role}</span>
            </label>
            <label className="wide">
              Institute name<span>{info.office.name}</span>
            </label>
          </>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <div className="prefs-actions">
        {editing ? (
          <>
            <button
              type="button"
              className="secondary-action"
              disabled={busy}
              onClick={() => {
                edit(false);
                info.mark(false);
                fail("");
              }}
            >
              Cancel
            </button>
            <button className="primary-action" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </button>
          </>
        ) : profile || info.office.admin ? (
          <button
            key="edit"
            type="button"
            className="primary-action"
            onClick={() => {
              say("");
              edit(true);
            }}
          >
            <Pencil size={16} />
            {profile ? "Edit profile" : "Edit institute"}
          </button>
        ) : (
          <p>Only an institute admin can edit these details.</p>
        )}
      </div>
    </form>
  );
}

type Usage = {
  plan: string;
  interval: string;
  status: string;
  expires: string | null;
  students: number;
  admins: number;
  accountants: number;
  student_limit: number;
  admin_limit: number;
  accountant_limit: number;
};
function Plan({ id }: { id: string }) {
  const [plan, set] = useState<Usage | null>();
  useEffect(() => {
    const controller = new AbortController();
    void browserClient()!
      .rpc("plan_usage", { tenant: id })
      .abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (!controller.signal.aborted) set(error ? null : data);
      });
    return () => controller.abort();
  }, [id]);
  if (!plan)
    return plan === null ? (
      <p role="alert">
        Usage unavailable. Please reopen this section to retry.
      </p>
    ) : (
      <p role="status">Loading usage…</p>
    );
  const limits: [string, number, number][] = [
    ["Active students", plan.students, plan.student_limit],
    ["Institute admins", plan.admins, plan.admin_limit],
    ["Accountants", plan.accountants, plan.accountant_limit],
  ];
  return (
    <div className="usage">
      <div>
        <strong>{plan.plan} plan</strong>
        <span>{plan.status}</span>
      </div>
      <p>
        Billing interval · {plan.interval}
        {plan.expires
          ? " · Expiry " +
            new Date(plan.expires).toLocaleDateString("en-IN", {
              dateStyle: "medium",
              timeZone: "Asia/Kolkata",
            })
          : ""}
      </p>
      {limits.map(([label, count, max]) => (
        <div key={label}>
          <label>{label}</label>
          <b>
            {count} / {max}
          </b>
          <progress aria-label={label} max={max || 1} value={count} />
        </div>
      ))}
    </div>
  );
}

function Security({ info }: { info: Props }) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState(false);
  async function signOut() {
    if (
      busy ||
      !confirm(
        "Sign out on all devices, including this one? Unsaved changes will be lost.",
      )
    )
      return;
    wait(true);
    try {
      const { error } = await browserClient()!.auth.signOut({
        scope: "global",
      });
      if (error) throw error;
      invalidateFinancialSession();
      info.mark(false);
      window.location.replace("/login/");
    } catch {
      fail(true);
      wait(false);
    }
  }
  return (
    <>
      <h3>Change password</h3>
      <p>
        Confirm your current password. You’ll need to sign in again on all
        devices.
      </p>
      <Passwords email={info.email} userId={info.userId} changed={info.mark} />
      <hr />
      <h3>Signed-in devices</h3>
      <p>
        Ends refresh sessions everywhere. Existing access tokens may work until
        they expire.
      </p>
      <button className="danger" disabled={busy} onClick={signOut}>
        <LogOut size={18} />
        Sign out on all devices
      </button>
      {error && <p role="alert">Couldn’t sign out everywhere. Please retry.</p>}
    </>
  );
}

export default function Settings(info: Props) {
  const [section, select] = useState<number | null>(null);
  const current = section ?? 0;
  function navigate(to: number | null) {
    if (to === section) return;
    if (info.dirty && !confirm("Discard unsaved changes?")) return;
    info.mark(false);
    select(to);
    document.getElementById("workspace")?.scrollIntoView();
  }
  return (
    <div className={"prefs " + (section === null ? "overview" : "opened")}>
      <div className="prefs-index">
        <div className="prefs-profile">
          <span>
            {info.name
              .trim()
              .split(/\s+/)
              .slice(0, 2)
              .map((w) => Array.from(w)[0])
              .join("")
              .toUpperCase()}
          </span>
          <div>
            <strong>{info.name}</strong>
            <small>{info.role}</small>
          </div>
        </div>
        <nav aria-label="Settings sections">
          {sections.map(({ name, icon: Icon }, i) => (
            <button
              key={name}
              aria-current={current === i ? "page" : undefined}
              onClick={() => navigate(i)}
            >
              <Icon size={20} />
              {name}
              <ChevronRight size={17} />
            </button>
          ))}
        </nav>
      </div>
      <div className="prefs-main">
        <button className="prefs-back link" onClick={() => navigate(null)}>
          <ArrowLeft size={17} />
          All settings
        </button>
        <section className="panel" key={section ?? "overview"}>
          <h2>{sections[current].name}</h2>
          <p>{sections[current].description}</p>
          <hr />
          {current === 0 || current === 1 ? (
            <Details profile={current === 0} info={info} />
          ) : current === 2 ? (
            <Branding
              name={info.office.name}
              admin={info.office.admin}
              logo={info.logo}
              mark={info.mark}
            />
          ) : current === 3 ? (
            <Plan id={info.office.id} />
          ) : (
            <Security info={info} />
          )}
        </section>
      </div>
    </div>
  );
}
