import type { Policy } from "@/lib/booking/policy";
import type { DepositInput } from "./defaultsActions";

export function depositFromPolicy(p: Pick<Policy, "deposit_mode" | "deposit_value" | "deposit_rule" | "deposit_over_minutes" | "full_price_online">): DepositInput {
  return {
    who: p.deposit_mode === "none" ? (p.full_price_online === false ? "none" : "full") : p.deposit_rule === "smart" ? "smart" : "all",
    mode: p.deposit_mode === "fixed" ? "fixed" : "percent",
    value: Number(p.deposit_value) > 0 ? Number(p.deposit_value) : 20,
    minutes: p.deposit_over_minutes ?? 60,
  };
}
