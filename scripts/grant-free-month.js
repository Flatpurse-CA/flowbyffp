// Gives one shop a free month (the AutoPilot guarantee, or a goodwill credit).
//
// It adds a credit equal to one month of the shop's current subscription price to
// the shop's Stripe customer balance. Stripe uses that credit on the next invoice,
// so it works for monthly and annual plans alike (annual: one twelfth of the year).
// A 100%-off coupon is NOT used, because on an annual plan it would make the whole
// year free.
//
// Usage (dry run first, then add --apply):
//   node --env-file=.env.local scripts/grant-free-month.js --handle jreahairs
//   node --env-file=.env.local scripts/grant-free-month.js --shop <shop uuid> --apply
//   ... --reason "AutoPilot guarantee, 60 days ended 2027-03-01"

// eslint-disable-next-line @typescript-eslint/no-require-imports -- plain Node/CommonJS script, run directly via `node`, not part of the Next.js build
const Stripe = require("stripe");

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const apply = process.argv.includes("--apply");
const shopId = arg("shop");
const handle = arg("handle");
const reason = arg("reason") || "Free month from FlatPurse Flow";

const { STRIPE_SECRET_KEY, NEXT_PUBLIC_SUPABASE_URL } = process.env;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
if (!STRIPE_SECRET_KEY || !NEXT_PUBLIC_SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing env. Run with: node --env-file=.env.local scripts/grant-free-month.js ...");
  process.exit(1);
}
if (!shopId && !handle) {
  console.error("Pass --shop <id> or --handle <booking handle>.");
  process.exit(1);
}

async function main() {
  const filter = shopId ? `id=eq.${encodeURIComponent(shopId)}` : `handle=eq.${encodeURIComponent(handle)}`;
  const res = await fetch(`${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/shops?${filter}&select=id,name,handle,plan,subscription_id,subscription_status`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  const shops = await res.json();
  if (!Array.isArray(shops) || shops.length !== 1) {
    console.error("Shop not found (or not unique):", shops);
    process.exit(1);
  }
  const shop = shops[0];
  if (!shop.subscription_id) {
    console.error(`${shop.name} has no Stripe subscription, so there is nothing to credit.`);
    process.exit(1);
  }

  const stripe = new Stripe(STRIPE_SECRET_KEY);
  const sub = await stripe.subscriptions.retrieve(shop.subscription_id);
  const price = sub.items.data[0].price;
  const yearly = price.recurring && price.recurring.interval === "year";
  const monthCents = yearly ? Math.round(price.unit_amount / 12) : price.unit_amount;
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;

  console.log(`Shop:         ${shop.name} (${shop.handle}), plan ${shop.plan}, status ${sub.status}`);
  console.log(`Price:        ${(price.unit_amount / 100).toFixed(2)} ${price.currency.toUpperCase()} per ${yearly ? "year" : "month"}`);
  console.log(`Credit:       ${(monthCents / 100).toFixed(2)} ${price.currency.toUpperCase()} (one month), used on the next invoice`);
  console.log(`Reason:       ${reason}`);

  if (!apply) {
    console.log("\nDry run. Add --apply to give the credit.");
    return;
  }
  const tx = await stripe.customers.createBalanceTransaction(customer, {
    amount: -monthCents,
    currency: price.currency,
    description: reason,
    metadata: { shop_id: shop.id, kind: "free_month" },
  });
  console.log(`\nDone. Balance transaction ${tx.id}; customer balance is now ${(tx.ending_balance / 100).toFixed(2)}.`);
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
