"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { House, ScrollText, PanelLeft, Eye, Layers } from "lucide-react";
import { Button } from "./ui/button";
import { cn } from "@/lib/utils";

const pages = [
  { href: "/", label: "Overview", Icon: House },
  { href: "/release-notes/", label: "Release notes", Icon: ScrollText },
];
export default function Shell({ children }: { children: React.ReactNode }) {
  const [compact, setCompact] = useState(false);
  const path = usePathname();
  const active = pages.find((page) => page.href === path);
  return (
    <div className="min-h-screen md:flex">
      <aside
        className={cn(
          "fixed inset-x-0 bottom-0 z-10 bg-sidebar text-white md:sticky md:top-0 md:flex md:h-screen md:shrink-0 md:flex-col",
          compact ? "md:w-20" : "md:w-60",
        )}
      >
        <div
          className={cn(
            "hidden h-20 items-center gap-3 text-2xl font-bold tracking-tight md:flex",
            compact ? "justify-center" : "px-6",
          )}
        >
          <Layers size={32} className="text-teal-300" />
          {!compact && "FeeDesk"}
        </div>
        <nav
          aria-label="Main"
          className="flex gap-2 p-3 pb-[max(12px,env(safe-area-inset-bottom))] md:mt-6 md:flex-col"
        >
          {pages.map(({ href, label, Icon }) => (
            <Link
              key={href}
              href={href}
              title={label}
              aria-label={label}
              aria-current={active?.href === href ? "page" : undefined}
              className={cn(
                "flex min-h-12 flex-1 items-center justify-center gap-3 rounded-lg text-sm font-medium text-slate-300 hover:bg-white/10",
                !compact && "md:justify-start md:px-4",
                active?.href === href && "bg-[#203952] text-white",
              )}
            >
              <Icon
                size={19}
                className={active?.href === href ? "text-teal-300" : ""}
              />
              <span className={compact ? "md:sr-only" : ""}>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="mt-auto hidden border-t border-white/10 py-6 text-center text-xs text-slate-300 md:block">
          {!compact && "FeeDesk "}v0.1.0
        </div>
      </aside>
      <div className="min-w-0 flex-1 pb-24 md:pb-0">
        <header className="flex h-17 items-center gap-3 border-b bg-card px-5 md:px-7">
          <Button
            size="icon"
            variant="ghost"
            className="hidden md:inline-flex"
            aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!compact}
            onClick={() => setCompact(!compact)}
          >
            <PanelLeft size={20} />
          </Button>
          <span className="hidden border-l pl-5 text-sm font-semibold md:block">
            {active?.label ?? "FeeDesk"}
          </span>
          <span className="flex items-center gap-2 text-xl font-bold md:hidden">
            <Layers className="text-primary" />
            FeeDesk
          </span>
          <span className="ml-auto flex items-center gap-2 rounded-full bg-muted px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <Eye size={15} />
            <span className="max-[370px]:hidden">Foundation preview</span>
            <span className="min-[370px]:hidden">Preview</span>
          </span>
        </header>
        <main className="mx-auto max-w-6xl p-4 sm:p-8 lg:p-10">{children}</main>
      </div>
    </div>
  );
}
