"use client";

/**
 * Loads Stripe Terminal's JavaScript SDK straight from Stripe. The npm loader
 * isn't used because it installs an old copy of the "stripe" package whose
 * types override the current one across the whole app.
 */
export type TerminalError = { code?: string; message: string };
export type TerminalReader = { id: string; label?: string | null; status?: string | null; device_type?: string };
export type TerminalIntent = { id: string; status: string };

export type Terminal = {
  discoverReaders(o?: { location?: string; simulated?: boolean }): Promise<{ discoveredReaders: TerminalReader[] } | { error: TerminalError }>;
  connectReader(r: TerminalReader, o?: { fail_if_in_use?: boolean }): Promise<{ reader: TerminalReader } | { error: TerminalError }>;
  disconnectReader(): Promise<unknown>;
  getConnectionStatus(): "connecting" | "connected" | "not_connected";
  getPaymentStatus(): "not_ready" | "ready" | "waiting_for_input" | "processing";
  collectPaymentMethod(clientSecret: string, o?: { config_override?: { skip_tipping?: boolean; tipping?: { eligible_amount?: number } } }): Promise<{ paymentIntent: TerminalIntent } | { error: TerminalError }>;
  processPayment(pi: TerminalIntent): Promise<{ paymentIntent: TerminalIntent } | { error: TerminalError }>;
  cancelCollectPaymentMethod(): Promise<unknown>;
};

type TerminalLib = {
  create(o: { onFetchConnectionToken: () => Promise<string>; onUnexpectedReaderDisconnect: () => void }): Terminal;
};

declare global {
  interface Window { StripeTerminal?: TerminalLib }
}

const SRC = "https://js.stripe.com/terminal/v1/";
let loading: Promise<TerminalLib> | null = null;

export function loadTerminal(): Promise<TerminalLib> {
  if (window.StripeTerminal) return Promise.resolve(window.StripeTerminal);
  loading ??= new Promise<TerminalLib>((resolve, reject) => {
    const el = document.createElement("script");
    el.src = SRC;
    el.async = true;
    const fail = () => {
      el.remove();
      loading = null; // so the next try loads it again
      reject(new Error("Couldn't load the card reader software. Check your internet connection and try again."));
    };
    el.onload = () => (window.StripeTerminal ? resolve(window.StripeTerminal) : fail());
    el.onerror = fail;
    document.head.appendChild(el);
  });
  return loading;
}
