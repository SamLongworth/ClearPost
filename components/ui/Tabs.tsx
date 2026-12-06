"use client";

import * as RadixTabs from "@radix-ui/react-tabs";
import type { ReactNode } from "react";

export const Tabs = RadixTabs.Root;
export const TabsContent = RadixTabs.Content;

/** `bordered={false}` when a parent row already draws the bottom border (for example tabs with a filter). */
export function TabsList({ children, label, bordered = true }: { children: ReactNode; label: string; bordered?: boolean }) {
  return (
    <RadixTabs.List aria-label={label} className={`no-scrollbar flex max-w-full gap-1 overflow-x-auto px-3 ${bordered ? "border-b border-line" : ""}`}>
      {children}
    </RadixTabs.List>
  );
}

export function TabsTrigger({ value, count, children }: { value: string; count?: number | string; children: ReactNode }) {
  return (
    <RadixTabs.Trigger
      value={value}
      className="h-11 shrink-0 cursor-pointer whitespace-nowrap border-0 border-b-2 border-transparent bg-transparent px-3 font-medium text-ink-secondary data-[state=active]:border-accent data-[state=active]:text-accent"
    >
      {children}
      {count !== undefined ? <span className="ml-1.5 font-normal text-muted">{count}</span> : null}
    </RadixTabs.Trigger>
  );
}
