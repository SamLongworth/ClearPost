"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type NavLink = { href: string; label: string; module?: string };

/** The links for an organisation's modules: "Home" only with more than one module, a module's links only with it. */
export function navLinks(modules: readonly string[]): NavLink[] {
  const all: NavLink[] = [
    { href: "/", label: "Home" },
    { href: "/payables", label: "Overview", module: "ap" },
    { href: "/review-queue", label: "Review queue", module: "ap" },
    { href: "/suppliers", label: "Suppliers", module: "ap" },
    { href: "/activity", label: "Activity log" },
    { href: "/settings", label: "Settings" },
  ];
  return all.filter((l) => (l.href === "/" ? modules.length > 1 : !l.module || modules.includes(l.module)));
}

/**
 * White links on the black top bar. The active link is white with a 2px #C9D3E8 underline (ink blue on
 * the black bar would fail contrast); the others are #C9D3E8 (12.4:1). On phones the row scrolls sideways.
 */
export function PrimaryNav({ modules }: { modules: readonly string[] }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Primary"
      className="order-3 -mx-4 flex w-[calc(100%+2rem)] gap-1 overflow-x-auto no-scrollbar border-t border-frame-line px-2 sm:order-2 sm:mx-0 sm:w-auto sm:self-stretch sm:overflow-visible sm:border-t-0 sm:px-0"
    >
      {navLinks(modules).map((l) => {
        const active = l.href === "/" ? pathname === "/" : pathname === l.href || pathname.startsWith(`${l.href}/`);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`flex h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 font-medium no-underline hover:no-underline sm:h-(--h-topbar) sm:px-3.5 ${
              active
                ? "border-on-frame-muted text-on-frame hover:text-on-frame"
                : "border-transparent text-on-frame-muted hover:text-on-frame"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
