"use client";
import { useState, useEffect, useMemo, Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Layers,
  Wallet,
  Clock3,
  ChartColumn,
  Settings,
  User,
  Ellipsis,
  PanelLeft,
  ChevronRight,
  FlaskConical,
  Plus,
} from "lucide-react";
import { academy, businessDate, demo } from "@/lib/demo";
import { Sheet, Data } from "./common";
const pages = [
  { url: "/", title: "Dashboard", icon: LayoutDashboard, short: "Home" },
  { url: "/students/", title: "Students", icon: Users },
  { url: "/classes/", title: "Classes & Fees", icon: Layers },
  { url: "/collect/", title: "Collect Fees", icon: Wallet, short: "Collect" },
  { url: "/pending/", title: "Pending Fees", icon: Clock3, short: "Dues" },
  { url: "/reports/", title: "Reports", icon: ChartColumn },
  { url: "/settings/", title: "Settings", icon: Settings },
  { url: "/profile/", title: "Profile", icon: User },
];
function NavItem({
  index,
  mobile = false,
  close,
}: {
  index: number;
  mobile?: boolean;
  close?: () => void;
}) {
  const path = usePathname();
  const { url, title, icon: Icon, short } = pages[index];
  return (
    <Link
      href={url}
      aria-current={path === url ? "page" : undefined}
      title={title}
      onClick={close}
    >
      {mobile && index === 3 ? (
        <span className="plus">
          <Plus size={26} />
        </span>
      ) : (
        <Icon size={21} />
      )}
      <span>{(mobile && short) || title}</span>
    </Link>
  );
}
function DesktopSidebar({
  compact,
  toggle,
}: {
  compact: boolean;
  toggle: () => void;
}) {
  return (
    <aside>
      <div className="brand">
        <svg width="33" height="34" viewBox="0 0 34 34" aria-hidden>
          <path
            fill="#639aff"
            d="M3 15 8 5Q9 2 14 2H34L31 8Q30 10 27 10H14L11 15Z"
          />
          <path
            fill="white"
            d="M0 32 6 19Q7 16 11 16H25L22 22Q21 24 18 24H12L8 32Z"
          />
        </svg>
        <span>FeeDesk</span>
      </div>
      <nav aria-label="Sidebar">
        {pages.slice(0, 7).map((p, i) => (
          <NavItem key={p.url} index={i} />
        ))}
      </nav>
      <button
        className="collapse-btn"
        aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!compact}
        onClick={toggle}
      >
        <PanelLeft size={20} />
        <span>Collapse sidebar</span>
      </button>
      <Link className="profile" href="/profile/" aria-label="Profile">
        <span className="avatar">NK</span>
        <span>
          {academy.user}
          <small>{academy.role}</small>
        </span>
        <ChevronRight size={16} />
      </Link>
    </aside>
  );
}
function MobileBottomNav() {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const more = [2, 5, 6, 7];
  return (
    <div className="mobile">
      <nav aria-label="Bottom navigation">
        {[0, 1, 3, 4].map((i) => (
          <NavItem key={i} index={i} mobile />
        ))}
        <button
          aria-expanded={open}
          className={more.some((i) => pages[i].url === path) ? "selected" : ""}
          onClick={() => setOpen(true)}
        >
          <Ellipsis size={21} />
          More
        </button>
      </nav>
      {open && (
        <Sheet title="More" close={() => setOpen(false)}>
          <nav className="more">
            {more.map((i) => (
              <NavItem key={i} index={i} close={() => setOpen(false)} />
            ))}
          </nav>
        </Sheet>
      )}
    </div>
  );
}
function LoadingSkeleton() {
  return (
    <div role="status" className="panel p-6">
      Loading demo…
      <div className="mt-4 h-28 rounded-lg bg-muted" />
    </div>
  );
}
export default function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  useEffect(() => {
    document.querySelector(".workspace")?.scrollTo(0, 0);
  }, [path]);
  const [compact, setCompact] = useState(false);
  const [day, setDay] = useState("");
  useEffect(() => {
    const tick = () => setDay(businessDate());
    const now = setTimeout(tick, 0);
    const interval = setInterval(tick, 60000);
    return () => {
      clearTimeout(now);
      clearInterval(interval);
    };
  }, []);
  const data = useMemo(() => (day ? demo(day) : null), [day]);
  return (
    <div className={compact ? "app compact" : "app"}>
      <DesktopSidebar compact={compact} toggle={() => setCompact(!compact)} />
      <div className="workspace min-w-0 flex-1">
        <header>
          <Image src={academy.logo} width={38} height={42} alt="" />
          <strong>{academy.name}</strong>
          <span className="demo">
            <FlaskConical size={15} />
            Demo Mode
          </span>
        </header>
        <main>
          <Suspense fallback={<LoadingSkeleton />}>
            {data ? (
              <Data.Provider value={data}>{children}</Data.Provider>
            ) : (
              <LoadingSkeleton />
            )}
          </Suspense>
        </main>
      </div>
      <MobileBottomNav />
    </div>
  );
}
