"use client";

/**
 * Tab berbasis Radix (navigasi keyboard dengan panah kiri/kanan).
 *   <Tabs value={tab} onValueChange={setTab} items={[{ value: "ttv", label: "TTV", icon: <Activity/> }]} />
 *   <TabPanel value="ttv">...</TabPanel>  (di dalam <Tabs>)
 */
import * as RTabs from "@radix-ui/react-tabs";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type TabItem = { value: string; label: ReactNode; icon?: ReactNode; badge?: ReactNode; hidden?: boolean };

export function Tabs({
  value,
  onValueChange,
  items,
  children,
  variant = "underline",
  className,
}: {
  value: string;
  onValueChange: (v: string) => void;
  items: TabItem[];
  children?: ReactNode;
  variant?: "underline" | "pill";
  className?: string;
}) {
  return (
    <RTabs.Root value={value} onValueChange={onValueChange} className={cn("min-w-0 max-w-full", className)}>
      <RTabs.List
        className={cn(
          "scrollbar-thin flex gap-1 overflow-x-auto",
          variant === "underline" ? "border-b border-border" : "rounded-xl bg-surface-2 p-1",
        )}
      >
        {items
          .filter((i) => !i.hidden)
          .map((item) => (
            <RTabs.Trigger
              key={item.value}
              value={item.value}
              className={cn(
                "inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm font-semibold text-muted transition-colors hover:text-fg [&_svg]:size-4",
                variant === "underline"
                  ? "-mb-px border-b-2 border-transparent px-3 py-2.5 data-[state=active]:border-primary-600 data-[state=active]:text-primary-700 dark:data-[state=active]:text-primary-300"
                  : "rounded-lg px-3 py-1.5 data-[state=active]:bg-surface data-[state=active]:text-fg data-[state=active]:shadow-soft",
              )}
            >
              {item.icon}
              {item.label}
              {item.badge}
            </RTabs.Trigger>
          ))}
      </RTabs.List>
      {children}
    </RTabs.Root>
  );
}

export function TabPanel({ value, children, className }: { value: string; children: ReactNode; className?: string }) {
  return (
    <RTabs.Content value={value} className={cn("pt-5 focus-visible:outline-none", className)}>
      {children}
    </RTabs.Content>
  );
}
