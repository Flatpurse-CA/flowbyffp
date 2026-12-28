import { getPlan, type BillablePlanKey } from "@/lib/plans";

/** AutoPilot flows and the plan that keeps them. */
const NEEDS: Record<string, BillablePlanKey> = {
  filler: "pro_plus", winback: "pro_plus", reminders: "pro_plus", birthday: "pro_plus",
  noshow: "pro", frontdesk: "pro",
};
const RANK: BillablePlanKey[] = ["starter", "pro", "pro_plus"];

/** The smallest plan that keeps every flow the shop is using and fits its team. */
export function planThatKeeps(input: { flows: string[]; staff: number }): BillablePlanKey {
  let rank = 0;
  for (const f of input.flows) rank = Math.max(rank, RANK.indexOf(NEEDS[f] ?? "starter"));
  while (rank < RANK.length - 1 && input.staff > (getPlan(RANK[rank]).teamMemberLimit ?? Infinity)) rank++;
  return RANK[rank];
}
