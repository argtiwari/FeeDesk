"use client";
import Story from "./story";
import { registrationEnabled } from "@/lib/registration";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ExternalLink,
  LoaderCircle,
} from "lucide-react";
import { useEffect, useState, useRef, type FormEvent } from "react";
import { browserClient } from "@/lib/supabase";
import { invalidateFinancialSession } from "@/lib/request-keys";

export default function Login() {
  const [state, setState] = useState<
    "checking" | "off" | "ready" | "pending" | "failed"
  >("checking");
  const [visible, show] = useState(false);
  const [entering, setEntering] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    const db = browserClient();
    if (!db) {
      const timer = setTimeout(() => setState("off"), 0);
      return () => clearTimeout(timer);
    }
    const {
      data: { subscription },
    } = db.auth.onAuthStateChange((event, session) => {
      if (session) {
        setEntering(true);
        window.location.replace("/app/");
      } else if (event === "INITIAL_SESSION" || event === "SIGNED_OUT") {
        if (event === "SIGNED_OUT") invalidateFinancialSession();
        setState("ready");
      }
    });
    return () => subscription.unsubscribe();
  }, []);
  const disabled = state !== "ready" && state !== "failed";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const db = browserClient();
    if (!db || busy.current || disabled) return;
    busy.current = true;
    setState("pending");
    const form = new FormData(e.currentTarget);
    try {
      const { data, error } = await db.auth.signInWithPassword({
        email: String(form.get("email")).trim(),
        password: String(form.get("password")),
      });
      if (!error && data.session) return; // SIGNED_IN performs the redirect.
    } catch {
      /* Use one message for network and credential failures. */
    }
    busy.current = false;
    setState("failed");
  }
  return (
    <main className="signin">
      <Story />
      <section aria-labelledby="login-title">
        <Link className="home-link" href="/">
          <ArrowLeft size={17} /> Back to homepage
        </Link>
        <div className="login-body">
          <Link className="card-logo" href="/" aria-label="MyFeeDesk homepage">
            <Image
              src="/brand/wordmark-light.svg"
              width={194}
              height={30}
              alt="MyFeeDesk"
              priority
            />
          </Link>
          <h1 id="login-title">Welcome back</h1>
          <p>Sign in to your MyFeeDesk account</p>
          <form onSubmit={submit} method="post" aria-busy={state === "pending"}>
            <label htmlFor="email">Email address</label>
            <div className="credential">
              <Mail />
              <input
                id="email"
                name="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                type="email"
                required
                disabled={disabled}
                placeholder="Enter your email address"
              />
            </div>
            <label htmlFor="password">Password</label>
            <div className="credential">
              <LockKeyhole />
              <input
                id="password"
                name="password"
                autoComplete="current-password"
                type={visible ? "text" : "password"}
                required
                disabled={disabled}
                placeholder="Enter your password"
              />
              <button
                type="button"
                disabled={disabled}
                aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => show(!visible)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            </div>
            <Link className="forgot" href="/forgot-password/">
              Forgot password?
            </Link>
            {state === "failed" && (
              <p role="alert">
                Unable to sign in. Check your details and try again.
              </p>
            )}
            {state === "off" && (
              <p role="status">
                Sign-in is unavailable on this site. You can still explore the
                demo.
              </p>
            )}
            <button className="sign-submit" disabled={disabled}>
              <span aria-live="polite">
                {state === "pending"
                  ? "Signing in…"
                  : state === "checking"
                    ? "Checking session…"
                    : "Sign in"}
              </span>
              {state === "pending" ? (
                <LoaderCircle className="pending-icon" size={20} />
              ) : (
                <ArrowRight size={20} />
              )}
            </button>
          </form>

          {registrationEnabled && (
            <Link href="/register/" className="sign-demo">
              Create account
            </Link>
          )}
          <Link href="/demo/" className="sign-demo" prefetch={false}>
            Try interactive demo <ExternalLink size={17} />
          </Link>
        </div>
      </section>
      {entering && (
        <div className="login-success" role="status">
          <Image
            src="/brand/symbol.svg"
            width={64}
            height={44}
            alt="MyFeeDesk"
          />
          Signing in…
        </div>
      )}
    </main>
  );
}
