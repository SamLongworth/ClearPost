import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "danger";
type Size = "md" | "sm";

const base =
  "inline-flex items-center justify-center whitespace-nowrap rounded-control border font-medium " +
  "disabled:cursor-not-allowed disabled:border-disabled disabled:bg-disabled disabled:text-muted";

const variants: Record<Variant, string> = {
  primary: "border-accent bg-accent text-white hover:border-accent-hover hover:bg-accent-hover",
  secondary: "border-line-strong bg-surface text-ink hover:bg-surface-subtle",
  danger: "border-line-strong bg-surface text-flagged-fg hover:bg-surface-subtle",
};

const sizes: Record<Size, string> = {
  md: "h-(--h-button) px-3.5",
  sm: "h-(--h-button-sm) px-3.5",
};

export function buttonClasses(variant: Variant = "secondary", size: Size = "md", className = "") {
  return [base, variants[variant], sizes[size], className].filter(Boolean).join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size };

export function Button({ variant, size, className, type = "button", ...rest }: ButtonProps) {
  return <button type={type} className={buttonClasses(variant, size, className)} {...rest} />;
}

type ButtonLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; variant?: Variant; size?: Size };

export function ButtonLink({ variant, size, className, ...rest }: ButtonLinkProps) {
  // Buttons that navigate are real links.
  return <Link className={buttonClasses(variant, size, `no-underline hover:no-underline ${className ?? ""}`)} {...rest} />;
}
