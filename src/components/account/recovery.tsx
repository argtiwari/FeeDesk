"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { KeyRound, MailCheck, ShieldCheck } from "lucide-react";
import {
  recoveryClient,
  readRecoveryLink,
  type RecoveryLink,
} from "@/lib/recovery";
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
  const client = useRef<ReturnType<typeof recoveryClient>>(null);
  const [verified, allow] =
    useState<NonNullable<ReturnType<typeof recoveryClient>>["auth"]>();
  const link = useRef<RecoveryLink | null>(null);
  useEffect(() => {
    if (!client.current) {
      if (reset) {
        link.current = readRecoveryLink(new URL(location.href));
        history.replaceState(null, "", "/reset-password/");
      }
      client.current = recoveryClient();
    }
    const timer = setTimeout(
      () =>
        setState(
          !client.current
            ? "off"
            : !reset
              ? "request"
              : link.current
                ? "confirm"
                : "invalid",
        ),
      0,
    );
    // A fragment-only navigation can reuse this document. Start a clean
    // recovery client instead of retaining a previously verified session.
    const restart = () => location.reload();
    if (reset) window.addEventListener("hashchange", restart);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("hashchange", restart);
    };
  }, [reset]);
  useEffect(() => {
    if (seconds === 0) return;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!client.current || busy || seconds) return;
    setBusy(true);
    fail(false);
    try {
      const { error } = await client.current.auth.resetPasswordForEmail(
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
    if (!client.current || busy || !link.current) return;
    setBusy(true);
    try {
      await client.current.verify(link.current);
      allow(client.current.auth);
      setState("password");
    } catch {
      setState("invalid");
    } finally {
      link.current = null;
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
                  ? "If an account matches this email, we’ll send a password reset link. Open the latest link in this browser."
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
