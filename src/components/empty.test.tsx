import { it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { demo } from "@/lib/demo";
import { Data } from "./common";
import Directory from "./directory";
import Dashboard from "./dashboard";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
it("renders empty lists and zero collections without invalid charts", () => {
  const data = {
    ...demo("2026-12-01"),
    today: 0,
    outstanding: 0,
    payments: [],
    monthly: [],
    students: [],
    overdue: [],
  };
  const markup = renderToStaticMarkup(
    <Data.Provider value={data}>
      <Dashboard />
      <Directory />
      <Directory pending />
    </Data.Provider>,
  );
  expect(markup).toContain("No students yet");
  expect(markup).toContain("No pending fees");
  expect(markup).toContain("No collections this month");
  expect(markup).not.toMatch(/NaN|Infinity/);
});
