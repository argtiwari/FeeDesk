"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { KeyRound, MailCheck, ShieldCheck } from "lucide-react";
import { temporaryAuth } from "@/lib/supabase";
import Passwords from "./passwords";
import Story from "./story";

export default function Recovery({ reset }: { reset: boolean }) {
  const [state, setState] = useState<
    | "checking"
    | "off"
    | "request"
    | "sent"
    | "confirm"
    | "invalid"
    | "password"
    | "done"
  >("checking");
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [failed, fail] = useState(false);
  const auth = useRef<ReturnType<typeof temporaryAuth>>(null);
  const [verified, allow] = useState<ReturnType<typeof temporaryAuth>>(null);
  const hash = useRef("");
  useEffect(() => {
    if (!auth.current) {
      auth.current = temporaryAuth();
      if (reset) {
        hash.current =
          new URLSearchParams(location.hash.slice(1)).get("token_hash") ?? "";
        history.replaceState(null, "", "/reset-password/");
      }
    }
    const timer = setTimeout(
      () =>
        setState(
          !auth.current
            ? "off"
            : !reset
              ? "request"
              : hash.current
                ? "confirm"
                : "invalid",
        ),
      0,
    );
    return () => clearTimeout(timer);
  }, [reset]);
  useEffect(() => {
    if (seconds === 0) return;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!auth.current || busy || seconds) return;
    setBusy(true);
    fail(false);
    try {
      const { error } = await auth.current.resetPasswordForEmail(
        String(new FormData(e.currentTarget).get("email")).trim(),
        { redirectTo: location.origin + "/reset-password/" },
      );
      // Even SMTP errors can distinguish a registered address.
      if (error && !navigator.onLine) throw error;
      setState("sent");
      setSeconds(60);
    } catch {
      fail(true);
    } finally {
      setBusy(false);
    }
  }
  async function verify() {
    if (!auth.current || busy || !hash.current) return;
    setBusy(true);
    try {
      const { data, error } = await auth.current.verifyOtp({
        type: "recovery",
        token_hash: hash.current,
      });
      if (error || !data.session) throw Error();
      allow(auth.current);
      setState("password");
    } catch {
      setState("invalid");
    } finally {
      hash.current = "";
      setBusy(false);
    }
  }
  const Icon =
    state === "done" ? ShieldCheck : state === "sent" ? MailCheck : KeyRound;
  return (
    <main className="signin recovery">
      <Story />
      <section>
        <div className="login-body">
          <Link href="/" className="card-logo">
            <Image
              src="/brand/wordmark-light.svg"
              alt="MyFeeDesk"
              width={194}
              height={30}
            />
          </Link>
          <Icon className="recovery-icon" size={46} />
          <h1 aria-live="polite">
            {
              {
                checking: "Checking access…",
                off: "Recovery unavailable",
                request: "Forgot password?",
                sent: "Check your inbox",
                confirm: "Reset your password",
                invalid: "Link unavailable",
                password: "Set a new password",
                done: "Password updated",
              }[state]
            }
          </h1>
          {(state === "request" || state === "sent") && (
            <>
              <p>
                {state === "sent"
                  ? "If an account matches this email, we’ll send a password reset link. Check your spam folder too."
                  : "Enter your account email to receive a secure password reset link."}
              </p>
              <form method="post" onSubmit={send}>
                <label htmlFor="email">Email address</label>
                <input
                  id="email"
                  required
                  name="email"
                  autoComplete="email"
                  placeholder="Enter your email address"
                  type="email"
                />
                {failed && (
                  <p role="alert">
                    Unable to reach the recovery service. Please try again.
                  </p>
                )}
                <button className="sign-submit" disabled={busy || seconds > 0}>
                  {busy
                    ? "Sending…"
                    : seconds
                      ? "Resend in " + seconds + "s"
                      : state === "sent"
                        ? "Resend link"
                        : "Send reset link"}
                </button>
              </form>
            </>
          )}
          {state === "confirm" && (
            <>
              <p>Continue only if you requested this password reset.</p>
              <button className="sign-submit" disabled={busy} onClick={verify}>
                {busy ? "Checking link…" : "Continue"}
              </button>
            </>
          )}
          {state === "password" && verified && (
            <Passwords recovery={verified} done={() => setState("done")} />
          )}
          {state === "invalid" && (
            <p>This link has expired, was already used or is invalid.</p>
          )}
          {state === "done" && (
            <p>Sign in with your new password to continue.</p>
          )}
          {(state === "invalid" || state === "password") && (
            <Link href="/forgot-password/" className="sign-demo">
              Request a new link
            </Link>
          )}
          <Link
            className={state === "done" ? "sign-submit" : "sign-demo"}
            href="/login/"
          >
            {state === "done" ? "Sign in" : "Back to sign in"}
          </Link>
        </div>
      </section>
    </main>
  );
}
