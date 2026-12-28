import { Capacitor, registerPlugin } from "@capacitor/core";

// Tap to Pay in the phone apps. iPhone uses our own plugin
// (ios/App/App/TerminalPlugin.swift), Android uses @capgo/capacitor-stripe-terminal.
// On the regular website chargeInPerson rejects, so web checkout is unaffected.
interface TerminalNativePlugin {
  provideConnectionToken(opts: { secret?: string; errorMessage?: string }): Promise<void>;
  discoverAndConnect(opts: { locationId: string }): Promise<{ readerId: string }>;
  collectAndConfirmPayment(opts: { clientSecret: string }): Promise<{ paymentIntentId: string; status: string }>;
  addListener(eventName: "connectionTokenRequested", listenerFunc: () => void): Promise<{ remove: () => void }>;
  addListener(eventName: string, listenerFunc: (data: Record<string, unknown>) => void): Promise<{ remove: () => void }>;
}

const TerminalNative = registerPlugin<TerminalNativePlugin>("Terminal");

let listenerAttached = false;

// iPhone: answers the plugin's "connectionTokenRequested" event with a token fetched
// inside the web view, where the signed-in session cookie lives.
function initTerminalBridge() {
  if (listenerAttached) return;
  listenerAttached = true;

  TerminalNative.addListener("connectionTokenRequested", async () => {
    try {
      await TerminalNative.provideConnectionToken({ secret: await connectionToken() });
    } catch (err) {
      await TerminalNative.provideConnectionToken({ errorMessage: err instanceof Error ? err.message : "Network error" });
    }
  });
}

const connectionToken = async () => {
  const res = await fetch("/api/terminal/connection-token", { method: "POST" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.secret) throw new Error(data.error ?? "Couldn't connect to Stripe. Check your connection.");
  return data.secret as string;
};

let androidReady: Promise<void> | null = null;

// Android uses the @capgo/capacitor-stripe-terminal plugin (Android 13+, NFC).
async function tapOnAndroid(clientSecret: string, locationId: string) {
  const { StripeTerminal, TerminalEventsEnum, TerminalConnectTypes } = await import("@capgo/capacitor-stripe-terminal");
  androidReady ??= (async () => {
    await StripeTerminal.addListener(TerminalEventsEnum.RequestedConnectionToken, async () => {
      // An empty token makes the SDK fail the connection instead of waiting forever.
      await StripeTerminal.setConnectionToken({ token: await connectionToken().catch(() => "") });
    });
    await StripeTerminal.initialize({ isTest: (process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "").startsWith("pk_test_") });
  })().catch((e) => { androidReady = null; throw e; });
  await androidReady;

  const { reader } = await StripeTerminal.getConnectedReader();
  if (!reader) {
    const { readers } = await StripeTerminal.discoverReaders({ type: TerminalConnectTypes.TapToPay, locationId });
    if (!readers[0]) throw new Error("This phone can't take Tap to Pay. It needs Android 13 or later, NFC and a recent security update. Use a QR code or text link.");
    await StripeTerminal.connectReader({ reader: readers[0] });
  }

  await StripeTerminal.collectPaymentMethod({ paymentIntent: clientSecret });
  // confirmPaymentIntent resolves before the bank answers. The result comes as an event.
  let finish: { ok: () => void; bad: (e: Error) => void };
  const result = new Promise<void>((ok, bad) => { finish = { ok, bad }; });
  const listeners = await Promise.all([
    StripeTerminal.addListener(TerminalEventsEnum.ConfirmedPaymentIntent, () => finish.ok()),
    StripeTerminal.addListener(TerminalEventsEnum.Failed, (f) => finish.bad(new Error(f?.message || "The card was declined. Try another card, a QR code or a text link."))),
  ]);
  try {
    await StripeTerminal.confirmPaymentIntent();
    await result;
  } finally {
    await Promise.all(listeners.map((l) => l.remove()));
  }
}

// Full in-person charge flow for one appointment. The server works out the amount.
// Connects to this phone's own Tap to Pay reader, then walks the customer
// through tapping their card. The payment captures itself; checkout then asks
// the server to record it.
export async function chargeInPerson(opts: { appointmentId: string; tip: number; locationId: string }) {
  if (!Capacitor.isNativePlatform()) throw new Error("Tap to Pay only works in the FlatPurse Flow app.");

  const createRes = await fetch("/api/terminal/create-payment-intent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appointmentId: opts.appointmentId, channel: "tap", tip: opts.tip }),
  });
  const createData = await createRes.json();
  if (!createRes.ok) throw new Error(createData.error ?? "Failed to create payment");

  if (Capacitor.getPlatform() === "android") return tapOnAndroid(createData.clientSecret, opts.locationId);

  initTerminalBridge();
  await TerminalNative.discoverAndConnect({ locationId: opts.locationId });
  await TerminalNative.collectAndConfirmPayment({ clientSecret: createData.clientSecret });
}
