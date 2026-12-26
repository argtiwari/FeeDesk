"use client";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft,
  ChartColumn,
  ChevronRight,
  Clock3,
  Ellipsis,
  FlaskConical,
  Layers,
  LayoutDashboard,
  PanelLeft,
  Settings,
  Users,
  Wallet,
} from "lucide-react";
import type { InstituteProfile, UserRole } from "@/lib/student-types";

const navItems = [
  {
    id: "dashboard",
    label: "Dashboard",
    short: "Home",
    icon: LayoutDashboard,
    href: "/demo/",
  },
  {
    id: "students",
    label: "Students",
    short: "Students",
    icon: Users,
    href: "/prototype/students/",
  },
  {
    id: "classes",
    label: "Classes",
    short: "Classes",
    icon: Layers,
    href: "/prototype/classes/",
  },
  {
    id: "collect",
    label: "Collect Fees",
    short: "Collect",
    icon: Wallet,
    href: "/demo/collect/",
  },
  {
    id: "pending",
    label: "Pending Fees",
    short: "Dues",
    icon: Clock3,
    href: "/demo/pending/",
  },
  {
    id: "reports",
    label: "Reports",
    short: "Reports",
    icon: ChartColumn,
    href: "/demo/reports/",
  },
  {
    id: "settings",
    label: "Settings",
    short: "Settings",
    icon: Settings,
    href: "/demo/settings/",
  },
];

export function StudentShell({
  institute,
  role,
  onRoleChange,
  activeSection = "students",
  children,
}: {
  institute: InstituteProfile;
  role: UserRole;
  onRoleChange: (next: UserRole) => void;
  activeSection?: "students" | "classes";
  children: React.ReactNode;
}) {
  const [compact, setCompact] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <div className={compact ? "app compact sm-app" : "app sm-app"}>
      <aside aria-label="Primary navigation">
        <div className="brand">
          {/* Exact original MyFeeDesk folded blue M logo */}
          <Image
            src="/brand/symbol.svg"
            alt="MyFeeDesk"
            width={32}
            height={24}
          />
          <span>MyFeeDesk</span>
        </div>

        <nav aria-label="Sidebar">
          {navItems.map(({ id, label, icon: Icon, href }) =>
            id === activeSection ? (
              <span
                key={id}
                className="sm-side-active"
                aria-current="page"
                title={label}
              >
                <Icon size={20} />
                <span>{label}</span>
              </span>
            ) : (
              <Link key={id} href={href} title={label}>
                <Icon size={20} />
                <span>{label}</span>
              </Link>
            ),
          )}
          <Link href="/" title="Back to website">
            <ArrowLeft size={20} />
            <span>Back to website</span>
          </Link>
        </nav>

        <button
          type="button"
          className="collapse-btn"
          aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!compact}
          onClick={() => setCompact((v) => !v)}
        >
          <PanelLeft size={19} />
          <span>Collapse sidebar</span>
        </button>

        <div className="profile sm-profile-foot">
          <span className="avatar">NK</span>
          <span>
            {institute.userName}
            <small>{role === "admin" ? "Institute Admin" : "Accountant"}</small>
          </span>
          <ChevronRight size={16} aria-hidden="true" />
        </div>
      </aside>

      <div className="workspace min-w-0 flex-1">
        <header className="sm-header">
          <Image src={institute.logo} width={36} height={40} alt="" />
          <div className="sm-header-title">
            <strong>{institute.name}</strong>
          </div>

          {/* Dev-only role switcher to preview Admin vs Accountant permissions */}
          <div className="sm-header-right">
            <div
              className="sm-role-switch"
              role="group"
              aria-label="Prototype role preview"
            >
              <button
                type="button"
                aria-pressed={role === "admin"}
                onClick={() => onRoleChange("admin")}
              >
                Admin
              </button>
              <button
                type="button"
                aria-pressed={role === "accountant"}
                onClick={() => onRoleChange("accountant")}
              >
                Accountant
              </button>
            </div>
            <span
              className="demo sm-proto-badge"
              title="Dev-only prototype with fictional records"
            >
              <FlaskConical size={14} />
              Prototype
            </span>
          </div>
        </header>

        <main className="sm-main">{children}</main>
      </div>

      <div className="mobile">
        <nav aria-label="Bottom navigation">
          <Link href="/demo/">
            <LayoutDashboard size={20} />
            <span>Home</span>
          </Link>
          {activeSection === "students" ? (
            <span className="sm-mobile-active" aria-current="page">
              <Users size={20} />
              <span>Students</span>
            </span>
          ) : (
            <Link href="/prototype/students/">
              <Users size={20} />
              <span>Students</span>
            </Link>
          )}
          {activeSection === "classes" ? (
            <span className="sm-mobile-active" aria-current="page">
              <Layers size={20} />
              <span>Classes</span>
            </span>
          ) : (
            <Link href="/prototype/classes/">
              <Layers size={20} />
              <span>Classes</span>
            </Link>
          )}
          <Link href="/demo/collect/">
            <Wallet size={20} />
            <span>Collect</span>
          </Link>
          <button
            type="button"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
          >
            <Ellipsis size={20} />
            <span>More</span>
          </button>
        </nav>

        {moreOpen && (
          <div
            className="sm-overlay"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMoreOpen(false);
            }}
          >
            <div
              className="sm-filter-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="More options"
            >
              <div className="sm-drawer-head">
                <h2>More</h2>
                <button
                  type="button"
                  className="sm-icon-btn"
                  aria-label="Close"
                  onClick={() => setMoreOpen(false)}
                >
                  ×
                </button>
              </div>
              <div className="sm-filter-sheet-body">
                <div className="sm-field">
                  <label>Preview role</label>
                  <div className="sm-role-switch sm-role-switch--sheet">
                    <button
                      type="button"
                      aria-pressed={role === "admin"}
                      onClick={() => {
                        onRoleChange("admin");
                        setMoreOpen(false);
                      }}
                    >
                      Institute Admin
                    </button>
                    <button
                      type="button"
                      aria-pressed={role === "accountant"}
                      onClick={() => {
                        onRoleChange("accountant");
                        setMoreOpen(false);
                      }}
                    >
                      Accountant
                    </button>
                  </div>
                </div>
                <nav className="sm-more-links">
                  <Link
                    href="/prototype/classes/"
                    onClick={() => setMoreOpen(false)}
                  >
                    <Layers size={18} /> Classes &amp; Batches
                  </Link>
                  <Link
                    href="/demo/pending/"
                    onClick={() => setMoreOpen(false)}
                  >
                    <Clock3 size={18} /> Pending Fees
                  </Link>
                  <Link
                    href="/demo/reports/"
                    onClick={() => setMoreOpen(false)}
                  >
                    <ChartColumn size={18} /> Reports
                  </Link>
                  <Link
                    href="/demo/settings/"
                    onClick={() => setMoreOpen(false)}
                  >
                    <Settings size={18} /> Settings
                  </Link>
                </nav>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
