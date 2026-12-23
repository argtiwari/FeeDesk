"use client";
import { useState } from "react";
import Image from "next/image";

const views = [
  {
    image: "dashboard",
    name: "Dashboard",
    caption:
      "Check today’s collection, the monthly total and outstanding fees at a glance.",
  },
  {
    image: "collect",
    name: "Collect fees",
    caption:
      "Search for a student, enter a payment and check the remaining balance.",
  },
  {
    image: "pending",
    name: "Pending fees",
    caption:
      "See overdue balances and narrow the list by batch, month or payment status.",
  },
];
export default function Showcase() {
  const [current, setCurrent] = useState(views[0]);
  return (
    <>
      <div role="group" aria-label="Product previews" className="switcher">
        {views.map((v) => (
          <button
            key={v.image}
            aria-pressed={v === current}
            onClick={() => setCurrent(v)}
          >
            {v.name}
          </button>
        ))}
      </div>
      <p className="intro" aria-live="polite">
        {current.caption}
      </p>
      <div className="devices">
        <div className="desktop-shot">
          <Image
            src={"/previews/" + current.image + ".webp"}
            alt={current.name + " in the desktop demo"}
            width={1440}
            height={1060}
          />
        </div>
        <div className="phone-shot">
          <Image
            src={"/previews/" + current.image + "-phone.webp"}
            alt={current.name + " in the mobile demo"}
            width={780}
            height={1688}
          />
        </div>
      </div>
    </>
  );
}
