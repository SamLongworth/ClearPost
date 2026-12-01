"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select } from "@/components/ui/Field";

/** Period selector. The chosen month is carried in ?period=YYYY-MM so pages can read it. */
export function PeriodSelect({ months }: { months: { value: string; label: string }[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const current = params.get("period") ?? months[0]?.value;
  return (
    <Select
      size="context"
      value={current}
      onChange={(e) => {
        const next = new URLSearchParams(params.toString());
        next.set("period", e.target.value);
        router.push(`${pathname}?${next.toString()}`);
      }}
    >
      {months.map((m) => (
        <option key={m.value} value={m.value}>
          {m.label}
        </option>
      ))}
    </Select>
  );
}
