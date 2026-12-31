"use client";
import { useState, useEffect, useRef } from "react";
import { browserClient, loadWorkspace, type Workspace } from "@/lib/supabase";
import {
  activateFinancialSession,
  invalidateFinancialSession,
  suspendFinancialSession,
} from "@/lib/request-keys";
import Image from "next/image";
import { registrationEnabled } from "@/lib/registration";
import WorkspaceView from "./workspace";
import { ShieldCheck } from "lucide-react";

type State =
  | { pending: string }
  | Workspace
  | "checking"
  | "blocked"
  | "error"
  | "leaving";
export default function Protected() {
  const [state, setState] = useState<State>("checking");
  const [previous, retain] = useState<Workspace | null>(null);
  const leaving = useRef(false);
  const revalidateRef = useRef<(() => void) | null>(null);
  function revalidate() {
    revalidateRef.current?.();
  }
  async function logout() {
    if (leaving.current) return;
    leaving.current = true;
    setState("leaving");
    invalidateFinancialSession();
    try {
      await browserClient()?.auth.signOut({ scope: "local" });
    } finally {
      window.location.replace("/login/");
    }
  }
  useEffect(() => {
    const client = browserClient();
    if (!client) {
      window.location.replace("/login/");
      return;
    }
    const db = client;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let expiry: ReturnType<typeof setTimeout>;
    let authSeq = 0;
    function clear() {
      controller?.abort();
      clearTimeout(timer);
      clearTimeout(expiry);
    }
    function refresh() {
      clear();
      if (leaving.current) return;
      const seq = ++authSeq;
      // Suspend new financial submissions while re-verifying; preserve metadata.
      suspendFinancialSession();
      setState("checking");
      if (document.hidden) return;
      const signal = (controller = new AbortController()).signal;
      // Leave the SDK's auth event lock before performing async operations.
      timer = setTimeout(async () => {
        try {
          const {
            data: { session },
          } = await db.auth.getSession();
          if (signal.aborted || seq !== authSeq || leaving.current) return;
          if (!session) {
            invalidateFinancialSession();
            window.location.replace("/login/");
            return;
          }
          const until = (session.expires_at ?? 0) * 1000 - Date.now();
          if (until <= 0) {
            await logout();
            return;
          }
          expiry = setTimeout(refresh, until);
          const {
            data: { user },
            error,
          } = await db.auth.getUser(session.access_token);
          if (signal.aborted || seq !== authSeq || leaving.current) return;
          if (error || !user) {
            if (error?.status === 401 || error?.status === 403) {
              await logout();
              return;
            }
            // Temporary Auth failure (e.g. 503/network): suspend, do NOT wipe metadata.
            suspendFinancialSession();
            setState("error");
            return;
          }
          // Wait until workspace authorization ALSO succeeds before activating.
          const workspace = await loadWorkspace(
            db,
            user.id,
            signal,
            user.email_confirmed_at ? (user.email ?? "") : "",
          );
          if (signal.aborted || seq !== authSeq || leaving.current) return;
          if (!workspace) {
            invalidateFinancialSession();
          } else {
            activateFinancialSession(user.id, { workspaceVerified: true });
          }
          retain(workspace);
          if (!workspace && registrationEnabled) {
            const { data } = await db
              .from("institute_applications")
              .select("institute_name")
              .eq("user_id", user.id)
              .is("approved_at", null)
              .abortSignal(signal)
              .maybeSingle()
              .throwOnError();
            if (signal.aborted || seq !== authSeq || leaving.current) return;
            if (data) return setState({ pending: String(data.institute_name) });
          }
          setState(workspace ?? "blocked");
        } catch {
          if (!signal.aborted && seq === authSeq && !leaving.current) {
            suspendFinancialSession();
            setState("error");
          }
        }
      }, 0);
    }
    const {
      data: { subscription },
    } = db.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session) {
        invalidateFinancialSession();
      }
      refresh();
    });
    revalidateRef.current = refresh;
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("pagehide", refresh);
    return () => {
      revalidateRef.current = null;
      clear();
      subscription.unsubscribe();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("pagehide", refresh);
    };
  }, []);
  if (typeof state === "object" && "pending" in state)
    return (
      <main className="access-state pending-review">
        <Image
          src="/brand/wordmark-light.svg"
          alt="MyFeeDesk"
          width={180}
          height={30}
        />
        <div>
          <ShieldCheck size={36} /> Email verified
        </div>
        <h1>Awaiting approval</h1>
        <strong>{state.pending}</strong>
        <p>
          We’ll review your institute details before opening your workspace.
          Refresh here or sign in again to check your status.
        </p>
        <button
          className="sign-submit"
          onClick={() => window.location.reload()}
        >
          Refresh status
        </button>
        <button className="link" onClick={logout}>
          Sign out
        </button>
      </main>
    );
  // Preserve drafts across tab changes and file pickers. Hide while reverifying.
  const active =
    typeof state === "object" ? state : state === "checking" ? previous : null;
  if (active)
    return (
      <div hidden={state === "checking"}>
        <WorkspaceView
          key={JSON.stringify([
            active.userId,
            active.offices.map((o) => [o.id, o.admin]),
          ])}
          workspace={active}
          logout={logout}
          onRevalidate={revalidate}
        />
      </div>
    );
  const issue = state === "blocked" || state === "error";
  return (
    <main className="access-state">
      <ShieldCheck size={38} className="text-primary" />
      <h1 aria-live="polite">
        {issue
          ? "Workspace unavailable"
          : state === "leaving"
            ? "Signing out…"
            : "Checking access…"}
      </h1>
      {issue && (
        <>
          <p>
            {state === "blocked"
              ? "Contact your institute administrator for access or sign in with another account."
              : "We couldn’t verify access. Please try again."}
          </p>
          <button className="link" onClick={() => window.location.reload()}>
            Try again
          </button>
          <button className="link" onClick={logout}>
            Sign out
          </button>
        </>
      )}
    </main>
  );
}
