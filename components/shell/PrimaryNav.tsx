"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/review-queue", label: "Review queue" },
  { href: "/suppliers", label: "Suppliers" },
  { href: "/activity", label: "Activity log" },
  { href: "/settings", label: "Settings" },
];

export function PrimaryNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Primary" className="flex gap-1 self-stretch">
      {LINKS.map((l) => {
        const active = l.href === "/" ? pathname === "/" : pathname === l.href || pathname.startsWith(`${l.href}/`);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`flex h-(--h-topbar) items-center border-b-2 px-3.5 font-medium no-underline hover:no-underline ${
              active
                ? "border-accent text-accent hover:text-accent"
                : "border-transparent text-ink-secondary hover:text-ink"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
