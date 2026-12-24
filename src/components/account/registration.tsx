"use client";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Clock, Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { registrationEnabled } from "@/lib/registration";
import { browserClient } from "@/lib/supabase";
import Story from "./story";
import "./registration.css";

const regions =
  "Andaman and Nicobar Islands|Andhra Pradesh|Arunachal Pradesh|Assam|Bihar|Chandigarh|Chhattisgarh|Dadra and Nagar Haveli and Daman and Diu|Delhi|Goa|Gujarat|Haryana|Himachal Pradesh|Jammu and Kashmir|Jharkhand|Karnataka|Kerala|Ladakh|Lakshadweep|Madhya Pradesh|Maharashtra|Manipur|Meghalaya|Mizoram|Nagaland|Odisha|Puducherry|Punjab|Rajasthan|Sikkim|Tamil Nadu|Telangana|Tripura|Uttar Pradesh|Uttarakhand|West Bengal".split(
    "|",
  );
function Choice({
  title,
  name,
  options,
}: {
  title: string;
  name: string;
  options: string[];
}) {
  return (
    <label>
      {title}
      <select name={name} required defaultValue="">
        <option value="" disabled>
          Select {title.toLowerCase()}
        </option>
        {options.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
}

function Password({ confirm = false }: { confirm?: boolean }) {
  const [visible, toggle] = useState(false);
  const [strength, setStrength] = useState("");
  const label = confirm ? "Confirm password" : "Password";
  return (
    <div>
      <label htmlFor={confirm ? "confirm-password" : "new-password"}>
        {label}
      </label>
      <div className="reg-secret">
        <input
          id={confirm ? "confirm-password" : "new-password"}
          name={confirm ? "confirmation" : "password"}
          type={visible ? "text" : "password"}
          required
          minLength={8}
          autoComplete="new-password"
          placeholder={
            confirm ? "Re-enter your password" : "At least 8 characters"
          }
          onChange={(e) => {
            const v = e.target.value;
            if (!confirm)
              setStrength(
                !v
                  ? ""
                  : v.length < 8
                    ? "Too short"
                    : v.length >= 14 && /\d/.test(v) && /[a-z]/i.test(v)
                      ? "Strong"
                      : "Fair · try a longer, unique phrase",
              );
          }}
        />
        <button
          type="button"
          aria-label={(visible ? "Hide " : "Show ") + label.toLowerCase()}
          onClick={() => toggle(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </div>
      {strength && <small role="status">Password strength · {strength}</small>}
    </div>
  );
}

export default function Registration() {
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState("");
  const [wait, setWait] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const started = useRef(false);
  const lock = useRef(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(location.search);
    const code = params.get("code");
    const invalid = params.has("error") || location.hash.includes("error=");
    if (code || invalid || location.hash)
      history.replaceState(null, "", "/register/");
    if (!registrationEnabled) return;
    const db = browserClient()!;
    async function check() {
      try {
        const current = await db.auth.getSession();
        if (current.data.session) {
          location.replace("/app/");
          return;
        }
        if (code) {
          const result = await db.auth.exchangeCodeForSession(code);
          if (result.data.session) {
            location.replace("/app/");
            return;
          }
        }
        if (code || invalid) throw new Error();
      } catch {
        setStep(3);
        setError(
          "This link expired or couldn’t be verified. Sign in if already verified, or request another email.",
        );
      }
      setChecking(false);
    }
    void check();
  }, []);
  useEffect(() => {
    if (checking) return;
    if (step === 1 && email) {
      emailInput.current?.focus();
      emailInput.current?.select();
    } else title.current?.focus();
  }, [step, checking, email]);
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || (step === 3 && wait > 0) || checking) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    setError("");
    if (step === 1) {
      if (value("full_name").length < 2)
        return setError("Enter your full name.");
      if (data.get("password") !== data.get("confirmation"))
        return setError("Passwords do not match.");
      if (email && value("email").toLowerCase() === email.toLowerCase())
        return setError(
          "Enter a different email address or return to your inbox instructions.",
        );
      setStep(2);
      return;
    }
    if (step === 2 && (value("institute_name").length < 2 || !value("city")))
      return setError("Enter your institute name and city.");
    const db = browserClient();
    if (!db) return;
    lock.current = true;
    setBusy(true);
    try {
      const options = { emailRedirectTo: location.origin + "/register/" };
      // A correction starts a separate signup. Never mutate an unverified identity.
      const address = step === 3 ? email || value("resend") : value("email");
      const result =
        step === 3
          ? await db.auth.resend({ type: "signup", email: address, options })
          : await db.auth.signUp({
              email: address,
              password: String(data.get("password")),
              options: {
                ...options,
                data: {
                  application: {
                    full_name: value("full_name"),
                    mobile: value("mobile"),
                    institute_name: value("institute_name"),
                    institute_type: value("institute_type"),
                    region: value("region"),
                    city: value("city"),
                    student_count: value("student_count"),
                  },
                },
              },
            });
      if (
        result.error &&
        !["user_already_exists", "email_exists"].includes(
          result.error.code ?? "",
        )
      )
        throw result.error;
      setEmail(address);
      setStep(3);
      setWait(60);
    } catch {
      setError(
        "We couldn’t complete this request. Please check your details and try again later.",
      );
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  return (
    <main className="signin registration">
      <Story />
      <section>
        <div className="reg-card">
          <Link className="reg-logo" href="/">
            <Image src="/brand/symbol.svg" width={53} height={36} alt="" />
            MyFeeDesk
          </Link>
          {!registrationEnabled || checking ? (
            <div className="reg-panel">
              <h1>
                {registrationEnabled
                  ? "Checking access…"
                  : "Registration is currently closed"}
              </h1>
              <Link className="sign-demo" href="/login/">
                Sign in
              </Link>
            </div>
          ) : (
            <>
              <p className="step">Step {step} of 3</p>
              <div className="reg-panel">
                <div className="progress" aria-hidden="true">
                  {[1, 2, 3].map((n) => (
                    <i key={n} className={n <= step ? "done" : ""} />
                  ))}
                </div>
                {step === 3 && (
                  <svg
                    className="envelope"
                    viewBox="0 0 160 106"
                    aria-hidden="true"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  >
                    <path
                      d="M26 45 80 7l54 38v48q0 8-8 8H34q-8 0-8-8Z"
                      fill="#ddebff"
                    />
                    <path
                      d="M44 56V9q0-6 6-6h60q6 0 6 6v47L80 80Z"
                      fill="white"
                    />
                    <path d="M58 20h44M58 33h44M58 46h26" stroke="#a8cbff" />
                    <path
                      d="m27 45 53 33 53-33M29 98l37-28m28 0 37 28M5 24l8 4m1-15 6 7m135 4-8 4m-1-15-6 7"
                      fill="none"
                    />
                  </svg>
                )}
                <h1 ref={title} tabIndex={-1}>
                  {
                    [
                      "Create your account",
                      "Set up your institute",
                      "Check your inbox",
                    ][step - 1]
                  }
                </h1>
                {step === 1 &&
                  (email ? (
                    <p id="correction">
                      Enter the correct email and a new password. This starts a
                      separate signup. The original link may still work.
                    </p>
                  ) : (
                    <p>Free for up to 49 active students.</p>
                  ))}
                <form method="post" onSubmit={submit} aria-busy={busy}>
                  <fieldset hidden={step !== 1} disabled={step === 3}>
                    <label>
                      Full name
                      <input
                        required
                        name="full_name"
                        autoComplete="name"
                        maxLength={100}
                        placeholder="Enter your full name"
                      />
                    </label>
                    <label htmlFor="mobile">Mobile number</label>
                    <div className="mobile-prefix">
                      <span>+91</span>
                      <input
                        id="mobile"
                        name="mobile"
                        autoComplete="tel-national"
                        type="tel"
                        inputMode="numeric"
                        pattern="[6-9][0-9]{9}"
                        title="Enter a 10-digit Indian mobile number starting with 6–9"
                        required
                        placeholder="Enter mobile number"
                      />
                    </div>
                    <label>
                      Email address
                      <input
                        ref={emailInput}
                        aria-describedby={email ? "correction" : undefined}
                        name="email"
                        autoComplete="email"
                        type="email"
                        required
                        placeholder="Enter your email address"
                      />
                    </label>
                    {step !== 3 && (
                      <>
                        <Password />
                        <Password confirm />
                      </>
                    )}
                  </fieldset>
                  <fieldset hidden={step !== 2} disabled={step !== 2}>
                    <label>
                      Institute name
                      <input
                        required
                        name="institute_name"
                        maxLength={150}
                        placeholder="Enter your institute name"
                      />
                    </label>
                    <Choice
                      title="Institute type"
                      name="institute_type"
                      options={[
                        "School",
                        "Coaching Centre",
                        "Sports Academy",
                        "Training Institute",
                        "Other",
                      ]}
                    />
                    <Choice
                      title="State / Union Territory"
                      name="region"
                      options={regions}
                    />
                    <label>
                      City
                      <input
                        required
                        autoComplete="address-level2"
                        name="city"
                        maxLength={100}
                        placeholder="Enter your city"
                      />
                    </label>
                    <Choice
                      title="Approximate student count"
                      name="student_count"
                      options={["1–49", "50–250", "251–750", "751+"]}
                    />
                  </fieldset>
                  {step === 3 && (
                    <>
                      {email ? (
                        <p>
                          If eligible, you’ll receive a verification link at{" "}
                          <strong>{email}</strong>. Open it in this browser.
                          Already verified? <Link href="/login/">Sign in</Link>
                        </p>
                      ) : (
                        <label>
                          Email address
                          <input
                            required
                            type="email"
                            name="resend"
                            autoComplete="email"
                          />
                        </label>
                      )}
                      <div className="review-note">
                        <Clock />
                        <span>
                          After verification, we’ll review your institute for
                          approval.
                        </span>
                      </div>
                    </>
                  )}
                  {error && <p role="alert">{error}</p>}
                  <button
                    className="sign-submit"
                    disabled={busy || (step === 3 && wait > 0)}
                  >
                    {busy ? (
                      "Please wait…"
                    ) : step === 1 ? (
                      <>
                        Continue <ArrowRight size={19} />
                      </>
                    ) : step === 2 ? (
                      "Send verification email"
                    ) : wait ? (
                      "Resend email in " + wait + "s"
                    ) : (
                      "Resend email"
                    )}
                  </button>
                  {step === 1 && email ? (
                    <button
                      type="button"
                      onClick={() => {
                        setError("");
                        setStep(3);
                      }}
                    >
                      Return to inbox instructions
                    </button>
                  ) : step === 1 ? (
                    <p>
                      Already registered? <Link href="/login/">Sign in</Link>
                    </p>
                  ) : step === 2 ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setStep(1);
                        setError("");
                      }}
                    >
                      <ArrowLeft size={18} />
                      Back
                    </button>
                  ) : email ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (emailInput.current)
                          emailInput.current.value = email;
                        setStep(1);
                        setError("");
                      }}
                    >
                      Change email
                    </button>
                  ) : (
                    <Link className="sign-demo" href="/login/">
                      Back to sign in
                    </Link>
                  )}
                </form>
              </div>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
