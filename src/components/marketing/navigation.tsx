"use client";
import { useState, useRef } from "react";
import { Menu, X, ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { links } from "./content";

export default function Navigation() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <header
      className="site-head"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          setOpen(false);
      }}
    >
      <div className="wrap bar">
        <a href="#home" className="word" onClick={() => setOpen(false)}>
          <Image
            src="/brand/wordmark-dark.svg"
            width={190}
            height={30}
            alt="MyFeeDesk"
            priority
          />
        </a>
        <button
          className="menu-trigger"
          ref={trigger}
          aria-expanded={open}
          aria-controls="site-links"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => {
            trigger.current?.focus();
            setOpen(!open);
          }}
        >
          {open ? <X /> : <Menu />}
        </button>
        {open && (
          <button
            className="menu-backdrop"
            tabIndex={-1}
            aria-label="Dismiss navigation"
            onClick={() => {
              setOpen(false);
              trigger.current?.focus();
            }}
          />
        )}
        <nav
          id="site-links"
          className={open ? "is-open" : ""}
          aria-label="Website"
        >
          {links.map(([id, name]) => (
            <a
              href={"#" + id}
              key={id}
              onClick={() => {
                setOpen(false);
                document.getElementById(id)?.focus({ preventScroll: true });
              }}
            >
              {name}
            </a>
          ))}
          {process.env.NEXT_PUBLIC_SUPABASE_URL &&
            process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY && (
              <Link className="account-entry" prefetch={false} href="/login/">
                Sign in
              </Link>
            )}
          <Link className="cta" prefetch={false} href="/demo/">
            Try Live Demo <ArrowRight size={18} />
          </Link>
        </nav>
      </div>
    </header>
  );
}
