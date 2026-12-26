"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MessageCircle, SlidersHorizontal, UserPlus } from "lucide-react";
import {
  pendingRows,
  pendingViews,
  academy,
  batches,
  fees,
  label,
  matches,
  money,
  statuses,
  type Student,
} from "@/lib/demo";
import {
  Breakdown,
  Currency,
  Empty,
  Identity,
  PageHeader,
  SearchInput,
  Sheet,
  Status,
  useDemo,
} from "./common";
import { Payments } from "./dashboard";
import { Button } from "./ui/button";

export function useFilters() {
  const params = useSearchParams();
  // Next updates search params in a transition. A controlled search field
  // must reflect each keystroke synchronously, even during rapid input.
  const [query, setQuery] = useState(params.get("q") ?? "");
  useEffect(() => {
    function restore() {
      setQuery(new URLSearchParams(location.search).get("q") ?? "");
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  function change(key: string, value: string, clear: string[] = []) {
    const url = new URL(location.href);
    clear.forEach((k) => url.searchParams.delete(k));
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    setQuery(url.searchParams.get("q") ?? "");
    history.replaceState(null, "", url);
  }
  return {
    get: (key: string) => (key === "q" ? query : params.get(key) || ""),
    change,
  };
}
function CollectLink({ student: s }: { student: Student }) {
  return s.balance ? (
    <Link className="link" href={"/demo/collect/?id=" + s.id}>
      Collect Fee
    </Link>
  ) : null;
}
function StudentDetails({
  student: s,
  close,
}: {
  student: Student;
  close: () => void;
}) {
  const { payments } = useDemo();
  const history = payments.filter((p) => p.student.id === s.id);
  return (
    <Sheet title="Student details" close={close}>
      <Identity student={s} detail={s.id + " · " + s.batch} />
      <div className="row">
        {s.mobile}
        <Status student={s} />
      </div>
      <Breakdown student={s} />
      <CollectLink student={s} />
      <h3>Payment history</h3>
      {history.length ? (
        <Payments items={history} />
      ) : (
        <Empty>No recent payments</Empty>
      )}
    </Sheet>
  );
}
function AddStudent({ close }: { close: () => void }) {
  const [preview, setPreview] = useState<Student>();
  return (
    <Sheet title="Add student" close={close}>
      <p>Demo only. Use fictional details. Nothing will be saved.</p>
      {preview ? (
        <>
          <Identity
            student={preview}
            detail={preview.batch + " · " + preview.mobile}
          />
          <div className="row">
            Monthly fee <Currency value={preview.current} />
          </div>
          <Button onClick={close}>Close preview</Button>
        </>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const batch = String(form.get("batch"));
            const current = fees[batches.indexOf(batch)];
            setPreview({
              name: String(form.get("name")).trim(),
              mobile: String(form.get("mobile")),
              batch,
              current,
              balance: current,
              id: "preview00",
              active: true,
              previous: 0,
              months: 0,
              status: "Due",
            });
          }}
        >
          <label>
            Student name
            <input name="name" required pattern=".*\S.*" maxLength={40} />
          </label>
          <label>
            Mobile number
            <input
              name="mobile"
              type="tel"
              pattern="[0-9]{10}"
              required
              placeholder="10 digits"
            />
          </label>
          <label>
            Batch
            <select name="batch">
              {batches.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
          <Button>Preview student</Button>
        </form>
      )}
    </Sheet>
  );
}
export default function Directory({ pending = false }: { pending?: boolean }) {
  const { students, overdue, day } = useDemo();
  const { get, change } = useFilters();
  const [filters, setFilters] = useState(false);
  const [adding, setAdding] = useState(false);
  const [selected, select] = useState<Student>();
  const [reminder, setReminder] = useState<Student>();
  const view = get("view") || "Overdue";
  const includeCurrent =
    view === "All outstanding" || view === "Partial payment";
  const offset = get("month");
  const monthLabel = (months: number) =>
    label(day, 0, { month: "long", year: "numeric" }, months);
  const months = [...new Set(pending ? overdue.map((s) => s.months) : [])].sort(
    (a, b) => a - b,
  );
  if (includeCurrent) months.unshift(0);
  const monthNames = new Map(months.map((m) => [m, monthLabel(m)]));
  const query = get("q"),
    batch = get("batch"),
    active = get("active"),
    status = get("status");
  const matching = students.filter(
    (s) => matches(s, query) && (!batch || batch === s.batch),
  );
  const list = pending
    ? pendingRows(matching, day, view, offset)
    : matching
        .filter(
          (s) =>
            (!active || active === (s.active ? "Active" : "Inactive")) &&
            (!status || (s.active && s.status === status)),
        )
        .map((student) => ({
          student,
          amount: student.balance,
          late: student.previous,
          now: student.current,
          days: 0,
        }));
  const amountLabel = !pending
    ? "Total outstanding"
    : !includeCurrent
      ? "Overdue amount"
      : offset === "0"
        ? "Current month fees due"
        : offset
          ? "Overdue amount"
          : "Total outstanding";
  const empty =
    !students.length && !pending
      ? "No students yet. Use Add student to preview a new student."
      : pending && !students.some((s) => s.balance)
        ? "No pending fees."
        : pending && !overdue.length && !includeCurrent
          ? "No overdue fees. Select All outstanding to see current dues."
          : "No matching students. Try another name, ID or mobile number, or adjust the filters.";
  function picker(key: string, title: string, options: readonly string[]) {
    return (
      <select
        aria-label={title}
        value={get(key)}
        onChange={(e) => change(key, e.target.value)}
      >
        <option value="">{title}</option>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    );
  }
  const controls = (
    <>
      {picker("batch", "All batches", batches)}
      {pending ? (
        <>
          <select
            aria-label="Fee status"
            value={view}
            onChange={(e) => change("view", e.target.value, ["month"])}
          >
            {pendingViews.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <select
            aria-label="All months"
            value={offset}
            onChange={(e) => change("month", e.target.value)}
          >
            <option value="">All months</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthNames.get(m)}
              </option>
            ))}
          </select>
        </>
      ) : (
        <>
          {picker("active", "All students", ["Active", "Inactive"])}
          {picker("status", "All payments", statuses)}
        </>
      )}
    </>
  );
  const count =
    ["batch", "month", "active", "status"].filter(get).length +
    Number(pending && view !== "Overdue");
  return (
    <>
      <PageHeader
        title={pending ? "Pending Fees" : "Students"}
        subtitle={
          pending
            ? view +
              " · " +
              (monthNames.get(Number(offset || -1)) ??
                (includeCurrent
                  ? "Overdue and current fees"
                  : "Earlier months only"))
            : students.length +
              " students · Outstanding includes overdue and current fees"
        }
      >
        {!pending && (
          <Button onClick={() => setAdding(true)}>
            <UserPlus size={17} />
            Add student
          </Button>
        )}
      </PageHeader>
      {pending && (
        <div className="stats mb-4">
          <div className="panel stat">
            <div>
              {amountLabel}
              <b className="red">
                <Currency value={list.reduce((n, row) => n + row.amount, 0)} />
              </b>
            </div>
          </div>
          <div className="panel stat">
            <div>
              {includeCurrent ? "Students with dues" : "Overdue students"}
              <b>{list.length}</b>
            </div>
          </div>
        </div>
      )}
      <section className="panel directory">
        <div className="toolbar">
          <SearchInput value={get("q")} onChange={(q) => change("q", q)} />
          <div className="filters">{controls}</div>
          <Button
            className="filter-btn md:hidden"
            aria-label="Filters"
            variant="ghost"
            onClick={() => setFilters(true)}
          >
            <SlidersHorizontal size={18} />
            {count || ""}
          </Button>
        </div>
        {!list.length ? (
          <Empty>{empty}</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Batch</th>
                <th>{pending ? "Month" : "Mobile"}</th>
                <th>{pending ? "Overdue" : "Status"}</th>
                <th className="amount">{amountLabel}</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map(({ student: s, amount, late, now, days }) => (
                <tr key={s.id}>
                  <td>
                    <button onClick={() => select(s)}>
                      <Identity student={s} />
                    </button>
                  </td>
                  <td>{s.batch}</td>
                  <td>
                    {pending
                      ? late && now
                        ? "Multiple months"
                        : monthNames.get(late ? s.months : 0)
                      : s.mobile}
                  </td>
                  <td>
                    {pending ? (
                      days ? (
                        days + " days overdue"
                      ) : (
                        "Not overdue"
                      )
                    ) : (
                      <Status student={s} />
                    )}
                  </td>
                  <td className={"amount " + (s.balance ? "red" : "")}>
                    <small className="md:hidden">{amountLabel}</small>
                    <Currency value={amount} />
                  </td>
                  <td>
                    <div className="actions">
                      <CollectLink student={s} />
                      {pending && late > 0 && (
                        <Button
                          aria-label={"WhatsApp reminder for " + s.name}
                          variant="ghost"
                          size="icon"
                          onClick={() => setReminder(s)}
                        >
                          <MessageCircle size={19} />
                        </Button>
                      )}
                      {!pending && !s.balance && (
                        <button className="link" onClick={() => select(s)}>
                          Details
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {filters && (
        <Sheet title="Filters" close={() => setFilters(false)}>
          {controls}
          <Button onClick={() => setFilters(false)}>
            Show results ({list.length})
          </Button>
        </Sheet>
      )}
      {adding && <AddStudent close={() => setAdding(false)} />}
      {selected && (
        <StudentDetails student={selected} close={() => select(undefined)} />
      )}
      {reminder && (
        <Sheet title="WhatsApp reminder" close={() => setReminder(undefined)}>
          <p className="rounded-lg bg-emerald-50 p-4 leading-6">
            Hello, {reminder.name} has an overdue fee of{" "}
            {money(reminder.previous)} for {monthLabel(reminder.months)} at{" "}
            {academy.name}. Please contact the academy to arrange payment. Thank
            you.
          </p>
          <small>Preview only. No message will be sent.</small>
        </Sheet>
      )}
    </>
  );
}
