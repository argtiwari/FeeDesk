"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <section className="panel p-6">
      <h2>Couldn’t load the demo</h2>
      <button className="link" onClick={reset}>
        Try again
      </button>
    </section>
  );
}
