"use client";

import { useState } from "react";
import { Button } from "./Button";

/** Copies `value` to the clipboard; says so for a moment, and announces it to screen readers. */
export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2500);
  }
  return (
    <>
      <Button size="sm" onClick={copy}>
        {state === "copied" ? "Copied" : label}
      </Button>
      <span role="status" className="sr-only">
        {state === "copied" ? "Address copied" : state === "failed" ? "Could not copy. Select the address and copy it yourself." : ""}
      </span>
    </>
  );
}
