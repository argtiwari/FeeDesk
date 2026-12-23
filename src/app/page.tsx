import Link from "next/link";
import {
  ArrowRight,
  PanelsTopLeft,
  Palette,
  ShieldCheck,
  Cloud,
  ChevronDown,
  CircleCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";

const features = [
  {
    icon: PanelsTopLeft,
    name: "Application shell",
    detail:
      "Collapse the sidebar on desktop or use the bottom navigation on smaller screens.",
  },
  {
    icon: Palette,
    name: "Design system",
    detail:
      "Shared colours, typography and buttons keep the interface consistent across pages.",
  },
  {
    icon: ShieldCheck,
    name: "Quality checks",
    detail:
      "TypeScript, ESLint, Prettier, Vitest and Playwright are configured for pull requests.",
  },
  {
    icon: Cloud,
    name: "Static export",
    detail:
      "Next.js generates static pages for Cloudflare Pages. This preview has no backend connection.",
  },
];
export default function Home() {
  return (
    <>
      <section className="relative isolate overflow-hidden rounded-panel border border-[#cde9e4] bg-[#eaf9f6] p-6 sm:p-9 lg:p-11">
        <div className="relative z-10 md:max-w-[60%]">
          <p className="flex items-center gap-2 text-xs font-bold tracking-[.15em] text-primary">
            <span className="h-0.5 w-6 bg-primary" />
            PHASE 01A
          </p>
          <h1 className="mt-4 text-3xl font-bold tracking-[-.04em] lg:text-[clamp(2rem,3vw,2.75rem)]">
            Welcome to FeeDesk
          </h1>
          <p className="mt-3 max-w-md text-base leading-7 text-muted-foreground">
            Student fee management for schools, coaching centres and academies
            across India.
          </p>
          <Button asChild className="mt-6">
            <Link href="/release-notes/">
              View release notes <ArrowRight size={17} />
            </Link>
          </Button>
        </div>
        <div
          aria-hidden
          className="mt-2 h-36 bg-[url(/campus.svg)] bg-contain bg-center bg-no-repeat md:absolute md:inset-y-5 md:right-4 md:mt-0 md:h-auto md:w-[39%]"
        />
      </section>
      <h2 className="mt-9 mb-4 text-xl font-semibold tracking-tight">
        Project foundation
      </h2>
      <div className="divide-y overflow-hidden rounded-panel border bg-card shadow-xs">
        {features.map(({ name, icon: Icon, detail }) => (
          <details key={name} className="group">
            <summary className="flex min-h-19 list-none items-center gap-3 px-3 hover:bg-slate-50 focus-visible:-outline-offset-4 sm:gap-4 sm:px-6">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted">
                <Icon size={20} />
              </span>
              <span className="text-sm font-semibold sm:text-base">{name}</span>
              <span className="ml-auto flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-success">
                <CircleCheck size={15} />
                Ready
              </span>
              <ChevronDown
                className="shrink-0 text-muted-foreground group-open:rotate-180"
                size={17}
              />
            </summary>
            <p className="px-5 pb-5 text-sm leading-6 text-muted-foreground sm:pl-20">
              {detail}
            </p>
          </details>
        ))}
      </div>
    </>
  );
}
