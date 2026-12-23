import Link from "next/link";
import { ArrowLeft } from "lucide-react";
export default function Notes() {
  return (
    <article className="rounded-panel border bg-card p-6 sm:p-10">
      <p className="text-sm font-semibold text-primary">Phase 01A · v0.1.0</p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight">Release notes</h1>
      <p className="my-5 leading-7">
        This first preview establishes the FeeDesk interface. Try the navigation
        and expand the foundation checklist to see what’s included.
      </p>
      <p className="text-muted-foreground">
        Sign-in, student records and fee collection are unavailable in this
        version. No institute data is stored.
      </p>
      <Link
        className="mt-6 inline-flex min-h-11 items-center gap-2 font-medium text-primary hover:underline"
        href="/"
      >
        <ArrowLeft size={18} />
        Back to overview
      </Link>
    </article>
  );
}
