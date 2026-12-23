"use client";
import { useEffect } from "react";
export default function Redirect({ to }: { to: string }) {
  useEffect(() => {
    location.replace(to + location.search + location.hash);
  }, [to]);
  return (
    <a className="inline-flex items-center p-6" href={to}>
      Continue to the MyFeeDesk demo
    </a>
  );
}
