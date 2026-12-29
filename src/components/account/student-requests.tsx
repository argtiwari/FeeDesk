"use client";
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  problem,
  profileIntent,
  type StudentApi,
  type Intent,
  type Match,
} from "@/lib/student-api";
import type { StudentDraft } from "@/lib/student-types";

// Never show rows from a previous filter, office or student while a new read is pending.
export function useRead<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  delay = 0,
  keepPrevious = false,
) {
  const [attempt, retry] = useState(0);
  const request = useMemo(() => ({ key, attempt }), [key, attempt]);
  const [result, set] = useState<{
    request: typeof request;
    data?: T;
    error?: ReturnType<typeof problem>;
  }>();
  const read = useEffectEvent(load);
  useEffect(() => {
    if (!request.key) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await read(
          AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]),
        );
        if (!controller.signal.aborted) set({ request, data });
      } catch (error) {
        if (!controller.signal.aborted) set({ request, error: problem(error) });
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request, delay]);
  const current = result?.request === request ? result : undefined;
  return {
    data:
      current?.data ?? (keepPrevious && !current ? result?.data : undefined),
    error: current?.error,
    loading: Boolean(key && !current),
    retry: () => retry((n) => n + 1),
  };
}
export function ReadStatus({ state }: { state: ReturnType<typeof useRead> }) {
  if (state.loading)
    return (
      <p role="status" className="student-message">
        Loading…
      </p>
    );
  if (!state.error) return null;
  return (
    <div className="student-message" role="alert">
      {state.error.kind === "retry"
        ? "Could not load student information."
        : state.error.message}{" "}
      <button type="button" className="sm-text-btn" onClick={state.retry}>
        Retry
      </button>
    </div>
  );
}
export function StudentDialog({
  label,
  children,
  close,
  drawer = false,
}: {
  label: string;
  children: ReactNode;
  close?: () => void;
  drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={drawer ? "student-layer" : "student-question"}
      onCancel={(e) => {
        e.preventDefault();
        close?.();
      }}
      onKeyDown={(e) => {
        if (!drawer) e.stopPropagation();
      }}
    >
      {children}
    </dialog>
  );
}

type Choice = {
  message: string;
  action: string;
  cancel?: string;
  resolve: (answer: boolean) => void;
};
export function useStudentWriter(
  api: StudentApi,
  refresh: () => void,
  stale: () => void,
  deny: () => void,
  recheckSeats: () => void,
) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [choice, ask] = useState<Choice>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  function confirm(message: string, action: string, cancel?: string) {
    return new Promise<boolean>((resolve) =>
      ask({ message, action, cancel, resolve }),
    );
  }
  function answer(ok: boolean) {
    choice?.resolve(ok);
    ask(undefined);
  }
  async function execute(intent: Intent, admission?: StudentDraft) {
    if (pending.current) return null;
    pending.current = true;
    setBusy(true);
    try {
      if (admission) {
        let matches: Match[];
        try {
          matches = await api.duplicates(admission);
        } catch (e) {
          if (problem(e).kind === "denied") {
            deny();
            return null;
          }
          await confirm(
            "Duplicate check unavailable. No admission was submitted. Try saving again.",
            "Back to admission",
          );
          return null;
        }
        if (!alive.current) return null;
        const exact = matches.filter(
          (m) => m.match_kind === "probable_duplicate",
        );
        if (exact.length) {
          if (
            !(await confirm(
              "A matching student already exists: " +
                exact
                  .map(
                    (m) =>
                      m.name +
                      " (" +
                      m.student_id +
                      ", " +
                      (m.active ? "active" : "inactive") +
                      ")",
                  )
                  .join(", ") +
                ". Is this a separate admission?",
              "Confirm separate admission",
              "Cancel",
            ))
          )
            return null;
          intent = profileIntent(admission, undefined, true);
        }
      }
      let send = api.prepare(intent);
      let attempts = 0;
      while (alive.current) {
        try {
          const result = await send();
          if (!alive.current) return null;
          refresh();
          return result.student;
        } catch (e) {
          if (!alive.current) return null;
          const { kind, message } = problem(e);
          if (kind === "denied") {
            deny();
            return null;
          }
          if (
            kind === "duplicate" &&
            admission &&
            !intent.args.p_confirm_duplicate
          ) {
            if (
              !(await confirm(message, "Confirm separate admission", "Cancel"))
            )
              return null;
            intent = profileIntent(admission, undefined, true);
            send = api.prepare(intent);
            continue;
          }
          if (kind === "stale" || kind === "missing") {
            await confirm(message, "Reload record");
            stale();
            return null;
          }
          if (kind === "retry") {
            const code = (e as { code?: string })?.code ?? "";
            if (["55P03", "40P01", "40001"].includes(code) && attempts++ < 2) {
              await new Promise((resolve) =>
                setTimeout(resolve, 300 * attempts),
              );
              continue;
            }
            if (
              await confirm(message, "Retry same request", "Refresh directory")
            )
              continue;
            stale();
            return null;
          }
          await confirm(message, "Back to details");
          if (kind === "invalid" && admission) recheckSeats();
          return null;
        }
      }
      return null;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const prompt = busy ? (
    <StudentDialog
      label="Student request"
      close={choice?.cancel ? () => answer(false) : undefined}
    >
      {choice ? (
        <>
          <p role="alert">{choice.message}</p>
          <div className="student-actions">
            {choice.cancel && (
              <button
                className="sm-btn sm-btn--secondary"
                onClick={() => answer(false)}
              >
                {choice.cancel}
              </button>
            )}
            <button
              className="sm-btn sm-btn--primary"
              onClick={() => answer(true)}
            >
              {choice.action}
            </button>
          </div>
        </>
      ) : (
        <p role="status">Checking and saving student…</p>
      )}
    </StudentDialog>
  ) : null;
  return { execute, prompt, busy };
}
