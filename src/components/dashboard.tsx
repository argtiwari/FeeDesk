"use client";
import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight,
  Banknote,
  CalendarDays,
  Wallet,
  Users,
  Clock3,
  Landmark,
  Smartphone,
  Plus,
  type LucideIcon,
} from "lucide-react";
import {
  label,
  methods,
  sum,
  type Payment,
  type Method,
  money,
} from "@/lib/demo";
import { Empty, Currency, Identity, useDemo, PageHeader } from "./common";
import { Button } from "./ui/button";

function StatCard({
  title,
  value,
  icon: Icon,
  tone,
}: {
  title: string;
  value: React.ReactNode;
  icon: LucideIcon;
  tone: number;
}) {
  return (
    <div className="panel stat">
      <span className={"tone" + tone}>
        <Icon size={23} />
      </span>
      <div>
        {title}
        <b>{value}</b>
      </div>
    </div>
  );
}
function Trend() {
  const [range, setRange] = useState(7);
  const { payments, day } = useDemo();
  const points = Array.from({ length: range }, (_, i) => {
    const offset = range - 1 - i;
    return {
      amount: sum(payments.filter((p) => p.days === offset)),
      date: label(day, offset),
    };
  });
  const top =
    Math.max(1, Math.ceil(Math.max(...points.map((p) => p.amount)) / 400000)) *
    400000;
  const x = (i: number) => (i * 600) / (range - 1);
  const y = (i: number) => 160 - (160 * points[i].amount) / top;
  const line = points
    .map((_, i) =>
      i === 0
        ? "M0 " + y(0)
        : "C" +
          [
            (x(i - 1) + x(i)) / 2,
            y(i - 1),
            (x(i - 1) + x(i)) / 2,
            y(i),
            x(i),
            y(i),
          ].join(" "),
    )
    .join(" ");
  return (
    <section className="panel block-panel">
      <div className="row">
        <h2>Collection trend</h2>
        <select
          aria-label="Trend period"
          value={range}
          onChange={(e) => setRange(Number(e.target.value))}
        >
          <option value="7">Last 7 days</option>
          <option value="14">Last 14 days</option>
        </select>
      </div>
      <div className="plot">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="gridline" style={{ top: i * 25 + "%" }}>
            <span>
              {i === 4
                ? "₹0"
                : i
                  ? "₹" + (top * (4 - i)) / 400000 + "k"
                  : "₹" + top / 100000 + "k"}
            </span>
          </div>
        ))}
        <svg viewBox="0 0 600 160" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id="area" x2="0" y2="1">
              <stop stopColor="#2563eb" stopOpacity=".18" />
              <stop offset="1" stopColor="#2563eb" stopOpacity=".01" />
            </linearGradient>
          </defs>
          <path d={line + " L600 160 H0Z"} fill="url(#area)" />
          <path
            d={line}
            fill="none"
            stroke="#2563eb"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {points.map(({ amount, date }, i) => (
          <div
            className="point"
            key={date}
            style={{ left: x(i) / 6 + "%", top: y(i) / 1.6 + "%" }}
            title={date + " · " + money(amount)}
          >
            <span className="sr-only">
              {date} {money(amount)}
            </span>
          </div>
        ))}
        {points.map(
          ({ date }, i) =>
            (range === 7 || i % 2 === 0) && (
              <span
                key={date}
                className="axis"
                style={{ left: x(i) / 6 + "%" }}
              >
                {date}
              </span>
            ),
        )}
      </div>
    </section>
  );
}
const icons = { UPI: Smartphone, Cash: Banknote, Bank: Landmark };
export function MethodIcon({ method }: { method: Method }) {
  const Icon = icons[method];
  return <Icon size={17} />;
}
const colors = ["#059669", "#2563eb", "#8b5cf6"];
function Breakdown() {
  const { monthly } = useDemo();
  const total = sum(monthly);
  const values = methods.map((m) => sum(monthly.filter((p) => p.method === m)));
  if (!total)
    return (
      <section className="panel block-panel">
        <h2>Payment methods</h2>
        <Empty>No collections this month.</Empty>
      </section>
    );
  const first = (values[0] * 100) / total;
  return (
    <section className="panel block-panel">
      <h2>Payment methods</h2>
      <div className="breakdown">
        <div
          className="donut"
          style={{
            background:
              "conic-gradient(" +
              colors[0] +
              " " +
              first +
              "%, " +
              colors[1] +
              " 0 " +
              (first + (values[1] * 100) / total) +
              "%, " +
              colors[2] +
              " 0)",
          }}
        >
          <div>
            <small>This month</small>
            <strong>
              <Currency value={total} />
            </strong>
          </div>
        </div>
        <div className="legend">
          {methods.map((m, i) => (
            <div key={m}>
              <i style={{ background: colors[i] }} />
              {m}
              <Currency value={values[i]} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
export function Payments({ items }: { items: Payment[] }) {
  const { day } = useDemo();
  return (
    <div className="payments">
      {items.map((p) => (
        <div className="payment" key={p.student.id}>
          <Identity
            student={p.student}
            detail={
              <>
                {p.student.batch}
                <span className="sm:hidden"> · {p.method}</span>
              </>
            }
          />
          <span className="method">
            <MethodIcon method={p.method} />
            {p.method}
          </span>
          <Currency value={p.amount} />
          <small>{p.days ? label(day, p.days) : p.time}</small>
        </div>
      ))}
    </div>
  );
}
function SectionTitle({ title, url }: { title: string; url: string }) {
  return (
    <div className="row">
      <h2>{title}</h2>
      <Link className="link" href={url} aria-label={"View all " + title}>
        View all <ArrowRight size={16} />
      </Link>
    </div>
  );
}
export default function Dashboard() {
  const { today, day, monthly, students, outstanding, payments, overdue } =
    useDemo();
  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={label(day, 0, {
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
        })}
      >
        <Button asChild>
          <Link href="/demo/collect/">
            <Plus size={19} />
            Collect Fee
          </Link>
        </Button>
      </PageHeader>
      <div className="stats">
        <StatCard
          title="Today’s Collection"
          tone={2}
          icon={Wallet}
          value={<Currency value={today} />}
        />
        <StatCard
          title="Monthly Collection"
          tone={0}
          icon={CalendarDays}
          value={<Currency value={sum(monthly)} />}
        />
        <StatCard
          title="Total Outstanding"
          tone={3}
          icon={Clock3}
          value={<Currency value={outstanding} />}
        />
        <StatCard
          title="Active Students"
          tone={1}
          icon={Users}
          value={students.filter((s) => s.active).length}
        />
      </div>
      <div className="dashboard">
        <Trend />
        <Breakdown />
        <section className="panel block-panel">
          <SectionTitle title="Recent payments" url="/demo/reports/" />
          {payments.length ? (
            <Payments items={payments.slice(0, 5)} />
          ) : (
            <Empty>No recent payments.</Empty>
          )}
        </section>
        <section className="panel block-panel">
          <SectionTitle title="Overdue students" url="/demo/pending/" />
          {!overdue.length && <Empty>No overdue fees.</Empty>}
          {overdue.slice(0, 5).map((s) => (
            <Link
              className="due-row"
              href={"/demo/collect/?id=" + s.id}
              key={s.id}
            >
              <Identity student={s} detail={s.batch} />
              <Currency value={s.previous} />
            </Link>
          ))}
        </section>
      </div>
    </>
  );
}
