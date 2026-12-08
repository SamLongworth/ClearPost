"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Wordmark } from "@/components/brand/Wordmark";

const LINKS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#features", label: "Features" },
  { href: "#security", label: "Security" },
];

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 0);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="mk-header" data-scrolled={scrolled || open}>
      <div className="mk-container mk-header-row">
        <Link href="/" className="mk-wordmark-link" aria-label="Clearpost home">
          <Wordmark height={36} />
        </Link>
        <nav aria-label="Sections" className="mk-nav-desktop">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} className="mk-nav-link">
              {l.label}
            </a>
          ))}
        </nav>
        <div className="mk-header-actions">
          <Link href="/login" className="mk-nav-link mk-login-desktop">
            Log in
          </Link>
          <button type="button" className="mk-menu-button" aria-expanded={open} aria-controls="mk-mobile-panel" onClick={() => setOpen((o) => !o)}>
            {open ? "Close" : "Menu"}
          </button>
          <a href="#walkthrough" className="mk-btn mk-btn-header">
            Request a walkthrough
          </a>
        </div>
      </div>
      {open && (
        <nav id="mk-mobile-panel" aria-label="Menu" className="mk-mobile-panel">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} className="mk-mobile-link" onClick={() => setOpen(false)}>
              {l.label}
            </a>
          ))}
          <Link href="/login" className="mk-mobile-link">
            Log in
          </Link>
        </nav>
      )}
    </header>
  );
}
