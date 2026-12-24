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
