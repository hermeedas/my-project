"use client";

import { useState } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";

interface Tab {
  id: string;
  label: string;
  icon?: React.ReactNode;
  count?: number;
}

interface TabsProps {
  tabs: Tab[];
  activeTab?: string;
  onChange?: (tabId: string) => void;
  children: React.ReactNode;
}

export function Tabs({ tabs, activeTab: controlledTab, onChange, children }: TabsProps) {
  const [internalTab, setInternalTab] = useState(tabs[0]?.id || "");
  const active = controlledTab ?? internalTab;

  return (
    <TabsPrimitive.Root
      value={active}
      onValueChange={(tabId) => {
        setInternalTab(tabId);
        onChange?.(tabId);
      }}
    >
      <TabsPrimitive.List
        aria-label="فیلترها"
        className="flex gap-1 overflow-x-auto rounded-2xl border border-border bg-surface-muted p-1"
      >
        {tabs.map((tab) => {
          const selected = active === tab.id;
          return (
          <TabsPrimitive.Trigger
            key={tab.id}
            value={tab.id}
            className={`flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2
              text-sm font-medium transition-all duration-200 outline-none
              data-[state=active]:bg-accent data-[state=active]:text-white data-[state=active]:shadow-sm
              data-[state=inactive]:text-text-secondary data-[state=inactive]:hover:bg-surface-hover
              data-[state=inactive]:hover:text-text
              focus-visible:ring-2 focus-visible:ring-accent/40`}
          >
            {tab.icon}
            {tab.label}
            {tab.count !== undefined && (
              <span
                className={`num-tabular rounded-full px-1.5 py-0.5 text-[11px] ${
                  // On the selected tab the badge sits on the blue accent pill:
                  // white-on-white/20 blends to #5182ef (≈3.6:1, fails WCAG AA).
                  // A dark overlay keeps the white count legible (7.9:1).
                  selected ? "bg-black/25" : "bg-surface-hover"
                }`}
              >
                {tab.count.toLocaleString("fa-IR")}
              </span>
            )}
          </TabsPrimitive.Trigger>
          );
        })}
      </TabsPrimitive.List>
      <TabsPrimitive.Content value={active} className="mt-4 outline-none">
        {children}
      </TabsPrimitive.Content>
    </TabsPrimitive.Root>
  );
}
