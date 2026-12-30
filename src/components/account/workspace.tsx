"use client";
import { useState, useRef, useEffect } from "react";
import dynamic from "next/dynamic";
import { studentsEnabled } from "@/lib/student-api";
import Image from "next/image";
import Link from "next/link";
import {
  Building2,
  LayoutDashboard,
  Users,
  IndianRupee,
  Layers,
  ChartColumn,
  ChevronDown,
  LogOut,
  Settings as Gear,
  ArrowLeft,
  ShieldCheck,
} from "lucide-react";
import type { Workspace } from "@/lib/supabase";
import { classesEnabled } from "@/lib/classes-api";
import { feesEnabled } from "@/lib/fees-api";
import RealClassesWorkspace from "./classes-integration";

import Settings from "./settings";
import { Logo, useLogo } from "./branding";
const sections = [
  { title: "Dashboard", icon: LayoutDashboard, description: "" },
  {
    title: "Students",
    icon: Users,
    description: "The student directory isn’t available yet.",
  },
  {
    title: "Fees",
    icon: IndianRupee,
    description: "Fee configuration isn’t available yet.",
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
  { title: "Settings", icon: Gear, description: "" },
];
const Students = dynamic(() => import("./students-integration"), {
  loading: () => <p role="status">Loading students…</p>,
});
const Fees = dynamic(() => import("./fees-integration"), {
  loading: () => <p role="status">Loading fees…</p>,
});
export default function WorkspaceView({
  workspace,
  logout,
  onRevalidate,
}: {
  workspace: Workspace;
  logout: () => void;
  onRevalidate?: () => void;
}) {
  const [choice, choose] = useState(0);
  const [page, go] = useState(0);
  const [menu, open] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [dirty, mark] = useState(false);
  const [profileName, setName] = useState(workspace.name);
  const [names, rename] = useState<Record<string, string>>({});
  const selected = workspace.offices[choice];
  const office = { ...selected, name: names[selected.id] ?? selected.name };
  const logo = useLogo(office.id);
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function leave() {
    if (dirty && !window.confirm("Discard unsaved changes?")) return false;
    mark(false);
    return true;
  }
  const role = office.admin ? "Institute Admin" : "Accountant";
  const available = sections.filter(
    (item) =>
      (item.title !== "Classes" || office.admin || classesEnabled) &&
      (item.title !== "Fees" || feesEnabled),
  );
  const links = available.map(({ title, icon: Icon }, index) => (
    <a
      key={title}
      href="#workspace"
      aria-current={page === index ? "page" : undefined}
      onFocus={(e) => {
        e.currentTarget.scrollIntoView({ inline: "nearest", block: "nearest" });
      }}
      onClick={(e) => {
        e.preventDefault();
        if (index === page || !leave()) return;
        go(index);
        document.getElementById("workspace")?.scrollIntoView();
        open(false);
      }}
    >
      <Icon size={21} />
      {title}
    </a>
  ));
  const { title, description, icon: Icon } = available[page];
  return (
    <div className="app real">
      <aside>
        <div className="brand">
          <Image src="/brand/symbol.svg" width={32} height={24} alt="" />
          MyFeeDesk
        </div>
        <nav aria-label="Workspace">{links}</nav>
        <Link
          onFocus={(e) => {
            e.currentTarget.scrollIntoView({
              inline: "nearest",
              block: "nearest",
            });
          }}
          onClick={(e) => {
            if (!leave()) e.preventDefault();
          }}
          href="/"
          className="collapse-btn mb-4"
        >
          <ArrowLeft size={18} />
          Back to website
        </Link>
      </aside>
      <div className="workspace flex-1">
        <header>
          <Logo name={office.name} url={logo.url} />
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
              onFocus={(e) => {
                e.currentTarget.scrollIntoView({
                  inline: "nearest",
                  block: "nearest",
                });
              }}
              onClick={(e) => {
                e.currentTarget.focus();
                open(!menu);
              }}
            >
              <span className="avatar">
                {Array.from(profileName.trim())[0]?.toUpperCase()}
              </span>
              <span>
                {profileName}
                <small>{role}</small>
              </span>
              <ChevronDown size={17} />
            </button>
            {menu && (
              <div className="account-options panel">
                <strong>{profileName}</strong>
                <small>{role}</small>
                {workspace.offices.length > 1 && (
                  <label>
                    Institute
                    <select
                      value={choice}
                      onChange={(e) => {
                        if (!leave()) return;
                        go(0);
                        choose(Number(e.target.value));
                        open(false);
                      }}
                    >
                      {workspace.offices.map((item, i) => (
                        <option value={i} key={item.id}>
                          {names[item.id] ?? item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <Link
                  onFocus={(e) => {
                    e.currentTarget.scrollIntoView({
                      inline: "nearest",
                      block: "nearest",
                    });
                  }}
                  onClick={(e) => {
                    if (!leave()) e.preventDefault();
                  }}
                  href="/"
                >
                  <ArrowLeft size={18} />
                  Back to website
                </Link>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (leave()) logout();
                  }}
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
          {title === "Settings" ? (
            <Settings
              key={office.id}
              office={office}
              role={role}
              userId={workspace.userId}
              email={workspace.email}
              name={profileName}
              setName={setName}
              rename={(name) => rename({ ...names, [office.id]: name })}
              dirty={dirty}
              mark={mark}
              logo={logo}
            />
          ) : title === "Students" && studentsEnabled ? (
            <Students
              key={office.id + String(office.admin)}
              institute={office}
            />
          ) : title === "Fees" && feesEnabled ? (
            <Fees
              key={office.id + String(office.admin)}
              institute={office}
              onBackToDashboard={() => go(0)}
              onRevalidate={onRevalidate}
            />
          ) : page === 0 ? (
            <>
              <section className="panel welcome-panel">
                <div>
                  <h2>Welcome, {profileName}</h2>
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
          ) : title === "Classes" && classesEnabled ? (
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
      <div className={links.length > 5 ? "mobile mobile-scrollable" : "mobile"}>
        <nav
          aria-label="Workspace"
          style={{
            gridTemplateColumns:
              "repeat(" + links.length + ",minmax(64px,1fr))",
          }}
        >
          {links}
        </nav>
      </div>
    </div>
  );
}
