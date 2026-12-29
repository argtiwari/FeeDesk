"use client";
import { useState, useRef } from "react";
import dynamic from "next/dynamic";
import { studentsEnabled } from "@/lib/student-api";
import Image from "next/image";
import Link from "next/link";
import {
  Building2,
  LayoutDashboard,
  Users,
  Layers,
  ChartColumn,
  ChevronDown,
  LogOut,
  School,
  ArrowLeft,
  ShieldCheck,
} from "lucide-react";
import type { Workspace } from "@/lib/supabase";
import { classesEnabled } from "@/lib/classes-api";
import RealClassesWorkspace from "./classes-integration";

const sections = [
  { title: "Dashboard", icon: LayoutDashboard, description: "" },
  {
    title: "Students",
    icon: Users,
    description: "The student directory isn’t available yet.",
  },
  {
    title: "Reports",
    icon: ChartColumn,
    description: "Reporting isn’t available yet.",
  },
  {
    title: "Classes",
    icon: Layers,
    description: "Class management isn’t available yet.",
  },
];
const Students = dynamic(() => import("./students-integration"), {
  loading: () => <p role="status">Loading students…</p>,
});
export default function WorkspaceView({
  workspace,
  logout,
}: {
  workspace: Workspace;
  logout: () => void;
}) {
  const [choice, choose] = useState(0);
  const [page, go] = useState(0);
  const [menu, open] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const office = workspace.offices[choice];
  const role = office.admin ? "Institute Admin" : "Accountant";
  const links = sections
    .slice(0, office.admin || classesEnabled ? 4 : 3)
    .map(({ title, icon: Icon }, index) => (
      <a
        key={title}
        href="#workspace"
        aria-current={page === index ? "page" : undefined}
        onClick={() => {
          go(index);
          open(false);
        }}
      >
        <Icon size={21} />
        {title}
      </a>
    ));
  const { title, description, icon: Icon } = sections[page];
  return (
    <div className="app real">
      <aside>
        <div className="brand">
          <Image src="/brand/symbol.svg" width={32} height={24} alt="" />
          MyFeeDesk
        </div>
        <nav aria-label="Workspace">{links}</nav>
        <Link href="/" className="collapse-btn mb-4">
          <ArrowLeft size={18} />
          Back to website
        </Link>
      </aside>
      <div className="workspace flex-1">
        <header>
          <span className="office-icon">
            <School size={23} />
          </span>
          <strong>{office.name}</strong>
          <div
            className="account-menu"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                open(false);
                trigger.current?.focus();
              }
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) open(false);
            }}
          >
            <button
              ref={trigger}
              aria-expanded={menu}
              aria-label="Account menu"
              onClick={(e) => {
                e.currentTarget.focus();
                open(!menu);
              }}
            >
              <span className="avatar">
                {Array.from(workspace.name.trim())[0]?.toUpperCase()}
              </span>
              <span>
                {workspace.name}
                <small>{role}</small>
              </span>
              <ChevronDown size={17} />
            </button>
            {menu && (
              <div className="account-options panel">
                <strong>{workspace.name}</strong>
                <small>{role}</small>
                {workspace.offices.length > 1 && (
                  <label>
                    Institute
                    <select
                      value={choice}
                      onChange={(e) => {
                        go(0);
                        choose(Number(e.target.value));
                        open(false);
                      }}
                    >
                      {workspace.offices.map((item, i) => (
                        <option value={i} key={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <Link href="/">
                  <ArrowLeft size={18} />
                  Back to website
                </Link>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={logout}
                >
                  <LogOut size={18} />
                  Sign out
                </button>
              </div>
            )}
          </div>
        </header>
        <main id="workspace" tabIndex={-1}>
          <h1 className="pagehead">{title}</h1>
          {page === 1 && studentsEnabled ? (
            <Students
              key={office.id + String(office.admin)}
              institute={office}
            />
          ) : page === 0 ? (
            <>
              <section className="panel welcome-panel">
                <div>
                  <h2>Welcome, {workspace.name}</h2>
                  <p>You’re signed in to your institute workspace.</p>
                </div>
                <dl>
                  {(
                    [
                      [Building2, "Institute", office.name],
                      [ShieldCheck, "Your role", role],
                    ] as const
                  ).map(([Glyph, label, value]) => (
                    <div key={String(label)}>
                      <Glyph size={21} />
                      <dt>{String(label)}</dt>
                      <dd>{String(value)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
              <section className="panel mt-5">
                <h2>Fee overview</h2>
                <div className="module-empty">
                  <ChartColumn />
                  <h3>Overview coming soon</h3>
                  <p>
                    Collections and outstanding fees will appear here when fee
                    tracking is available.
                  </p>
                </div>
              </section>
            </>
          ) : page === 3 && classesEnabled ? (
            <RealClassesWorkspace
              key={office.id}
              institute={office}
              onBackToDashboard={() => go(0)}
            />
          ) : (
            <section className="panel module-empty">
              <Icon />
              <h2>{title} coming soon</h2>
              <p>{description}</p>
              <button className="link" onClick={() => go(0)}>
                Back to dashboard
              </button>
            </section>
          )}
        </main>
      </div>
      <div className="mobile">
        <nav
          aria-label="Workspace"
          style={{ gridTemplateColumns: "repeat(" + links.length + ",1fr)" }}
        >
          {links}
        </nav>
      </div>
    </div>
  );
}
