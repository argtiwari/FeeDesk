import "@/components/students/students.css";
import "@/components/classes/classes.css";
import { PrototypeProvider } from "@/components/prototype/prototype-store";

export default function PrototypeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <PrototypeProvider>{children}</PrototypeProvider>;
}
