"use client";

import * as RadixTabs from "@radix-ui/react-tabs";
import type { ReactNode } from "react";

export const Tabs = RadixTabs.Root;
export const TabsContent = RadixTabs.Content;

export function TabsList({ children, label }: { children: ReactNode; label: string }) {
  return (
    <RadixTabs.List aria-label={label} className="flex gap-1 border-b border-line px-3">
      {children}
    </RadixTabs.List>
  );
}

export function TabsTrigger({ value, count, children }: { value: string; count?: number | string; children: ReactNode }) {
  return (
    <RadixTabs.Trigger
      value={value}
      className="h-11 cursor-pointer border-0 border-b-2 border-transparent bg-transparent px-3 font-medium text-ink-secondary data-[state=active]:border-accent data-[state=active]:text-accent"
    >
      {children}
      {count !== undefined ? <span className="ml-1.5 font-normal text-muted">{count}</span> : null}
    </RadixTabs.Trigger>
  );
}
