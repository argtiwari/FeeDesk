import "@fontsource-variable/inter/index.css";
import "./globals.css";
import Shell from "@/components/shell";

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
} as const;
export const metadata = {
  title: "FeeDesk | Demo Mode",
  description: "Student fee management for Indian institutes.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
