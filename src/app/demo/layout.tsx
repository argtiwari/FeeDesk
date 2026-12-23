import Shell from "@/components/shell";
export const metadata = {
  title: "MyFeeDesk | Interactive demo",
  description:
    "Explore a sample institute with fictional student records and simulated fee payments.",
  robots: { index: false, follow: false },
};
export default function DemoLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <Shell>{children}</Shell>;
}
