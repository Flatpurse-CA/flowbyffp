"use client";

import { loadTerminal, type Terminal } from "@/lib/terminal/loadTerminal";

/**
 * Runs a smart reader (WisePOS E or Stripe Reader S700) from the browser with
 * Stripe's JavaScript SDK. The reader and this device must be on the same Wi-Fi.
 */
let terminal: Terminal | null = null;
let connectedId: string | null = null;

async function getTerminal(): Promise<Terminal> {
  if (terminal) return terminal;
  const lib = await loadTerminal();
  terminal = lib.create({
    onFetchConnectionToken: async () => {
      const res = await fetch("/api/terminal/connection-token", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.secret) throw new Error(data.error ?? "Couldn't reach Stripe");
      return data.secret as string;
    },
    onUnexpectedReaderDisconnect: () => { connectedId = null; /* the next payment reconnects */ },
  });
  return terminal;
}

async function connect(stripeReaderId: string): Promise<Terminal> {
  const t = await getTerminal();
  if (t.getConnectionStatus() === "connected") {
    if (connectedId === stripeReaderId) return t;
    await t.disconnectReader();
    connectedId = null;
  }
  const found = await t.discoverReaders();
  if ("error" in found) throw new Error(found.error.message);
  const reader = found.discoveredReaders.find((r) => r.id === stripeReaderId);
  if (!reader) throw new Error("This reader isn't showing up. Check that it's on and connected to Wi-Fi.");
  if (reader.status === "offline") throw new Error("Your reader is offline. Turn it on and check its Wi-Fi.");
  const r = await t.connectReader(reader, { fail_if_in_use: true });
  if ("error" in r) {
    throw new Error(r.error.code === "in_use" ? "Another device is using this reader. Finish there, then try again." : "Couldn't connect to the reader. Put this device on the same Wi-Fi as the reader and try again.");
  }
  connectedId = stripeReaderId;
  return t;
}

/** Shows the bill on the reader, takes the card, and returns the finished payment's id. */
export async function payOnReader(o: { stripeReaderId: string; clientSecret: string; tipOn: boolean; tipBaseCents?: number; onStep?: (s: "connecting" | "waiting" | "processing") => void }): Promise<string> {
  o.onStep?.("connecting");
  const t = await connect(o.stripeReaderId);
  o.onStep?.("waiting");
  const got = await t.collectPaymentMethod(o.clientSecret, {
    config_override: o.tipOn ? { ...(o.tipBaseCents ? { tipping: { eligible_amount: o.tipBaseCents } } : {}) } : { skip_tipping: true },
  });
  if ("error" in got) throw new Error(got.error.code === "canceled" ? "Payment cancelled" : got.error.message);
  o.onStep?.("processing");
  const done = await t.processPayment(got.paymentIntent);
  if ("error" in done) throw new Error(done.error.message || "The card was declined. Try another card.");
  return done.paymentIntent.id;
}

export async function cancelOnReader(): Promise<void> {
  if (terminal?.getPaymentStatus() === "waiting_for_input") await terminal.cancelCollectPaymentMethod().catch(() => {});
}
