"use client";
import { useEffect, useRef, createContext, useContext } from "react";
import { Search, X, Inbox } from "lucide-react";
import { demo, money, type Student } from "@/lib/demo";
import { Button } from "./ui/button";

export const Data = createContext<ReturnType<typeof demo> | null>(null);
export function useDemo() {
  return useContext(Data)!;
}
type Children = { children: React.ReactNode };
export function PageHeader({
  title,
  children,
  subtitle,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="pagehead">
      <div>
        <h1>{title}</h1>
        {subtitle && <div className="subtitle">{subtitle}</div>}
      </div>
      {children}
    </div>
  );
}
export function Currency({ value }: { value: number }) {
  return (
    <span className={value >= 100000000 ? "money large" : "money"}>
      {money(value)}
    </span>
  );
}
export function Identity({
  student: s,
  detail = s.id,
}: {
  student: Student;
  detail?: React.ReactNode;
}) {
  return (
    <span className="identity">
      <span
        aria-hidden
        className={"avatar tone" + (Number(s.id.slice(-2)) % 5)}
      >
        {s.name
          .split(" ")
          .slice(0, 2)
          .map((n) => n[0])
          .join("")}
      </span>
      <span>
        <strong>{s.name}</strong>
        <small>{detail}</small>
      </span>
    </span>
  );
}
export function Status({ student: s }: { student: Student }) {
  return (
    <span className={"badge " + (s.active ? s.status : "")}>
      {s.active ? s.status : "Inactive"}
    </span>
  );
}
export function Empty({ children }: Children) {
  return (
    <div className="empty">
      <Inbox className="mx-auto mb-2" />
      {children}
    </div>
  );
}
export function SearchInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="search">
      <Search size={19} />
      <input
        ref={input}
        aria-label="Search students"
        type="search"
        placeholder="Name, ID, mobile"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <X size={17} />
        </Button>
      )}
    </div>
  );
}
export function Sheet({
  title,
  children,
  close,
}: { title: string; close: () => void } & Children) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="stack">
        <div className="row">
          <h2>{title}</h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close"
            onClick={close}
          >
            <X />
          </Button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Breakdown({ student: s }: { student: Student }) {
  return (
    <div className="ledger">
      <div>
        Overdue amount
        <Currency value={s.previous} />
      </div>
      <div>
        Current month fees due
        <Currency value={s.current} />
      </div>
      <div className="total">
        Total outstanding
        <Currency value={s.balance} />
      </div>
    </div>
  );
}
