"use client";

import { createContext, useContext, type ReactNode } from "react";
import { SHOP_TZ } from "@/lib/dashboard/shopTime";

// The signed-in shop's time zone for dashboard screens. Set once in the
// dashboard layout from shops.timezone; every time shown in the dashboard
// should be formatted with it, never a hard-coded zone.
const ShopTzContext = createContext<string>(SHOP_TZ);

export function ShopTzProvider({ tz, children }: { tz: string; children: ReactNode }) {
  return <ShopTzContext.Provider value={tz}>{children}</ShopTzContext.Provider>;
}

export function useShopTz(): string {
  return useContext(ShopTzContext);
}
