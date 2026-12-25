import type { NextConfig } from "next";
// Reject misplaced secrets before Next can inline public variables.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (
  (url && !/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(url)) ||
  (key && !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))
) {
  throw new Error(
    "Invalid public Supabase configuration. Use the project URL and a publishable key only.",
  );
}
const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  // Prototype routes use *.dev.tsx so they run only in local development and
  // are completely excluded from production static exports (no stub HTML).
  pageExtensions:
    process.env.NODE_ENV === "development"
      ? ["tsx", "ts", "jsx", "js", "dev.tsx"]
      : ["tsx", "ts", "jsx", "js"],
};
export default config;
