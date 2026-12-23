"use client";
import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MessageCircle, SlidersHorizontal, UserPlus } from "lucide-react";
import {
  age,
  batches,
  fees,
  label,
  matches,
  money,
  statuses,
  type Student,
} from "@/lib/demo";
import {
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
  function change(key: string, value: string) {
    const url = new URL(location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    history.replaceState(null, "", url);
  }
  return { get: (key: string) => params.get(key) || "", change };
}
function CollectLink({ student: s }: { student: Student }) {
  return s.balance ? (
    <Link className="link" href={"/collect/?id=" + s.id}>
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
      <div className="row">
        Outstanding <Currency value={s.balance} />
      </div>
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
  const month = (s: Student) =>
    label(day, 0, { month: "long", year: "numeric" }, s.months);
  const list = (pending ? overdue : students).filter(
    (s) =>
      matches(s, get("q")) &&
      (!get("batch") || s.batch === get("batch")) &&
      (pending
        ? !get("month") || get("month") === month(s)
        : (!get("active") ||
            get("active") === (s.active ? "Active" : "Inactive")) &&
          (!get("status") || (s.active && s.status === get("status")))),
  );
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
        picker("month", "All months", [...new Set(overdue.map(month))])
      ) : (
        <>
          {picker("active", "All students", ["Active", "Inactive"])}
          {picker("status", "All payments", statuses)}
        </>
      )}
    </>
  );
  const count = ["batch", "month", "active", "status"].filter(get).length;
  return (
    <>
      <PageHeader
        title={pending ? "Pending Fees" : "Students"}
        subtitle={
          pending ? "Overdue instalments" : students.length + " students"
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
              Total overdue
              <b className="red">
                <Currency value={list.reduce((n, s) => n + s.previous, 0)} />
              </b>
            </div>
          </div>
          <div className="panel stat">
            <div>
              Overdue students<b>{list.length}</b>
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
          <Empty>No matching students. Try another search or filter.</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Batch</th>
                <th>{pending ? "Month" : "Mobile"}</th>
                <th>{pending ? "Overdue" : "Status"}</th>
                <th className="amount">
                  {pending ? "Pending" : "Outstanding"}
                </th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <td>
                    <button onClick={() => select(s)}>
                      <Identity student={s} />
                    </button>
                  </td>
                  <td>{s.batch}</td>
                  <td>{pending ? month(s) : s.mobile}</td>
                  <td>
                    {pending ? (
                      age(day, s.months) + " days"
                    ) : (
                      <Status student={s} />
                    )}
                  </td>
                  <td className={"amount " + (s.balance ? "red" : "")}>
                    <Currency value={pending ? s.previous : s.balance} />
                  </td>
                  <td>
                    <div className="actions">
                      <CollectLink student={s} />
                      {pending && (
                        <Button
                          aria-label={"WhatsApp reminder for " + s.name}
                          variant="ghost"
                          size="icon"
                          onClick={() => select(s)}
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
      {selected &&
        (pending ? (
          <Sheet title="WhatsApp reminder" close={() => select(undefined)}>
            <p className="rounded-lg bg-emerald-50 p-4 leading-6">
              Hello, {selected.name} has an overdue fee of{" "}
              {money(selected.previous)} for {month(selected)} at The Hunt
              Football Academy. Please contact the academy to arrange payment.
              Thank you.
            </p>
            <small>Preview only. No message will be sent.</small>
          </Sheet>
        ) : (
          <StudentDetails student={selected} close={() => select(undefined)} />
        ))}
    </>
  );
}
