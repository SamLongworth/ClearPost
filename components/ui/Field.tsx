import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

const control =
  "rounded-control border border-line-strong bg-surface text-ink placeholder:text-muted";

export function Input({ className = "", ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`h-(--h-button) px-2 ${control} ${className}`} {...rest} />;
}

/** Native select, styled to the tokens. `size="context"` is the 28px bar variant. */
export function Select({
  size = "md",
  className = "",
  ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> & { size?: "md" | "context" }) {
  const height = size === "context" ? "h-(--h-select) px-1.5 font-medium" : "h-(--h-button) px-2";
  return <select className={`${height} ${control} ${className}`} {...rest} />;
}

/** A visible label wrapping its control, with optional hint text beneath. */
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-muted">
      {label}
      {children}
      {hint ? <span className="text-[12px]">{hint}</span> : null}
    </label>
  );
}
