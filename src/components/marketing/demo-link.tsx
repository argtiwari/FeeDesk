import { registrationEnabled } from "@/lib/registration";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
export default function Demo({ children }: { children: React.ReactNode }) {
  return (
    <Link className="cta" prefetch={false} href="/demo/">
      {children}
      <ArrowRight size={21} />
    </Link>
  );
}

export function GetStarted() {
  return registrationEnabled ? (
    <Link className="cta" href="/register/" prefetch={false}>
      Get Started Free <ArrowRight size={21} />
    </Link>
  ) : null;
}
