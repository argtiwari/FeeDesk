import "@fontsource-variable/inter/index.css";
import "./globals.css";
export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
} as const;
export const metadata = {
  metadataBase: new URL("https://myfeedesk.pages.dev/"),
  icons: {
    icon: [
      { url: "/brand/symbol.svg", type: "image/svg+xml" },
      ...[192, 512].map((n) => ({
        url: "/brand/icon-" + n + ".png",
        sizes: n + "x" + n,
        type: "image/png",
      })),
    ],
    apple: "/brand/icon-180.png",
  },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>{children}</body>
    </html>
  );
}
