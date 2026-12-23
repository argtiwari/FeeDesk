import { academy } from "@/lib/demo";
import { PageHeader } from "@/components/common";
export default function Profile() {
  return (
    <>
      <PageHeader title="Profile" />
      <section className="panel block-panel">
        <h2>{academy.user}</h2>
        <p>
          {academy.role} · {academy.name}
        </p>
      </section>
    </>
  );
}
