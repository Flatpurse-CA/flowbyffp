"use client";

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

const never = () => () => {};

/** Full-screen steps render on the page body, above the dashboard's top bar and tab bar. */
export function OnTop({ children }: { children: React.ReactNode }) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  return inBrowser ? createPortal(children, document.body) : null;
}
