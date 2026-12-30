import { Eye, EyeOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { browserClient, temporaryAuth } from "@/lib/supabase";
import { invalidateFinancialSession } from "@/lib/request-keys";

function Secret({ name, label }: { name: string; label: string }) {
  const [show, toggle] = useState(false);
  return (
    <div>
      <label htmlFor={name}>{label}</label>
      <div className="password-box">
        <input
          required
          minLength={name === "current" ? 1 : 8}
          type={show ? "text" : "password"}
          name={name}
          id={name}
          autoComplete={
            name === "current" ? "current-password" : "new-password"
          }
        />
        <button
          type="button"
          aria-label={(show ? "Hide " : "Show ") + label.toLowerCase()}
          onClick={() => toggle(!show)}
        >
          {show ? <EyeOff size={20} /> : <Eye size={20} />}
        </button>
      </div>
    </div>
  );
}

type Mode =
  | {
      recovery: NonNullable<ReturnType<typeof temporaryAuth>>;
      done: () => void;
    }
  | { email: string; userId: string; changed: (v: boolean) => void };
export default function Passwords(props: Mode) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);
  const reset = "recovery" in props;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const values = new FormData(form);
    const password = String(values.get("password"));
    if (password !== values.get("repeat"))
      return setMessage("The new passwords don’t match.");
    const current = String(values.get("current"));
    if (!reset && password === current)
      return setMessage("Choose a different password.");
    setBusy(true);
    setMessage("");
    const auth = reset ? props.recovery : temporaryAuth();
    let saved = false;
    try {
      if (!auth) throw Error();
      if (!reset) {
        const verified = await auth.signInWithPassword({
          email: props.email,
          password: current,
        });
        if (verified.error || verified.data.user?.id !== props.userId)
          throw Error();
      }
      const result = await auth.updateUser(
        reset ? { password } : { password, current_password: current },
      );
      if (result.error) throw result.error;
      saved = true;
      invalidateFinancialSession();
      form.reset();
      if (!reset) props.changed(false);
      const { error } = await auth.signOut({ scope: "global" });
      if (error) throw error;
      if (reset) {
        const main = browserClient();
        if (
          main &&
          (await main.auth.getSession()).data.session?.user.id ===
            result.data.user.id
        )
          await main.auth.signOut({ scope: "local" });
        props.done();
      } else {
        setSuccess(true);
        await browserClient()?.auth.signOut({ scope: "local" });
        window.location.replace("/login/");
      }
    } catch {
      if (saved) {
        setSuccess(true);
        setMessage(
          "Password changed. We couldn’t confirm sign-out on every device. Sign in again and retry global sign-out.",
        );
      } else
        setMessage(
          reset
            ? "Couldn’t reset your password. Try a stronger password or request a new link."
            : "Couldn’t change your password. Check your current password and try again.",
        );
    } finally {
      if (!reset && !saved)
        await auth?.signOut({ scope: "local" }).catch(() => {});
      setBusy(false);
    }
  }
  return (
    <form
      className="security-form"
      method="post"
      onSubmit={submit}
      onInput={() => {
        if (!reset) props.changed(true);
      }}
    >
      {!reset && <Secret name="current" label="Current password" />}
      <Secret name="password" label="New password" />
      <small>Use at least 8 characters.</small>
      <Secret name="repeat" label="Confirm password" />
      {message && <p role="alert">{message}</p>}
      <button
        className="primary-action"
        disabled={busy || success || (!reset && !props.email)}
      >
        {busy ? "Updating…" : reset ? "Reset password" : "Change password"}
      </button>
    </form>
  );
}
