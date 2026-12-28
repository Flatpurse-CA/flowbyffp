// A tiny in-memory stand-in for the Supabase client, enough for the voice code.
type Row = Record<string, unknown>;
export type Db = Record<string, Row[]>;
const UNIQUE: Record<string, string[][]> = { voice_calls: [["conversation_id"]], voice_opt_outs: [["business_id", "phone_e164"]], voice_client_holds: [["client_id", "starts_at"]], appointments: [["voice_conversation_id", "voice_slot_id"]] };
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const cmp = (v: unknown) => (typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? +new Date(v) : v) as number;

export function fakeDb(db: Db) {
  const from = (table: string) => {
    const rows = (db[table] ??= []);
    const where: ((r: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" | "delete" | "upsert" = "select", payload: Row[] = [], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}, one: "maybe" | "single" | null = null;
    let sort: { k: string; asc: boolean } | null = null, max = Infinity;
    const add = (f: (r: Row) => boolean) => { where.push(f); return q; };
    const clash = (r: Row) => rows.find((x) => (UNIQUE[table] ?? []).some((keys) => keys.every((k) => r[k] != null && x[k] === r[k]) && (table !== "voice_client_holds" || !x.consumed_at)));
    const make = (p: Row): Row => {
      const r: Row = { id: uuid(), created_at: new Date().toISOString(), ...p };
      if (table.startsWith("voice_")) r.business_id = r.shop_id ?? r.client_id ?? null;
      for (const k of ["withdrawn_at", "consumed_at", "finished_at", "booking_ref", "lead_id"]) r[k] ??= null;
      return r;
    };
    const run = () => {
      let out: Row[] = [];
      if (op === "insert" || op === "upsert") {
        for (const p of payload) {
          const r = make(p), old = clash(r);
          if (old && op === "insert") return { data: null, error: { code: "23505", message: "duplicate key" } };
          if (old) { if (!opts.ignoreDuplicates) Object.assign(old, p); out.push(old); } else { rows.push(r); out.push(r); }
        }
      } else {
        out = rows.filter((r) => where.every((f) => f(r)));
        if (op === "update") out.forEach((r) => Object.assign(r, payload[0]));
        if (op === "delete") rows.splice(0, rows.length, ...rows.filter((r) => !out.includes(r)));
      }
      if (sort) out = [...out].sort((a, b) => (cmp(a[sort!.k]) < cmp(b[sort!.k]) ? -1 : 1) * (sort!.asc ? 1 : -1));
      out = out.slice(0, max).map((r) => ({ ...r }));
      return one ? { data: out[0] ?? null, error: null } : { data: out, error: null };
    };
    const q = {
      select: () => q,
      insert: (p: Row | Row[]) => { op = "insert"; payload = [p].flat(); return q; },
      update: (p: Row) => { op = "update"; payload = [p]; return q; },
      upsert: (p: Row, o = {}) => { op = "upsert"; payload = [p]; opts = o; return q; },
      delete: () => { op = "delete"; return q; },
      eq: (k: string, v: unknown) => add((r) => r[k] === v), neq: (k: string, v: unknown) => add((r) => r[k] !== v),
      in: (k: string, v: unknown[]) => add((r) => v.includes(r[k])), is: (k: string, v: unknown) => add((r) => (r[k] ?? null) === v),
      not: (k: string, _o: string, v: unknown) => add((r) => (r[k] ?? null) !== v),
      gt: (k: string, v: unknown) => add((r) => r[k] != null && cmp(r[k]) > cmp(v)), gte: (k: string, v: unknown) => add((r) => r[k] != null && cmp(r[k]) >= cmp(v)),
      lt: (k: string, v: unknown) => add((r) => r[k] != null && cmp(r[k]) < cmp(v)), lte: (k: string, v: unknown) => add((r) => r[k] != null && cmp(r[k]) <= cmp(v)),
      or: (s: string) => { const conv = /conversation_id\.eq\."([^"]*)"/.exec(s)?.[1]; return add((r) => cmp(r.expires_at) <= Date.now() || r.conversation_id === conv); },
      order: (k: string, o?: { ascending?: boolean }) => { sort ??= { k, asc: o?.ascending !== false }; return q; }, limit: (x: number) => { max = x; return q; },
      maybeSingle: () => { one = "maybe"; return q; }, single: () => { one = "single"; return q; },
      // Runs on the next tick, so two requests really do interleave.
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve().then(run).then(res, rej),
    };
    return q;
  };
  return { from, rpc: async (name: string, a: { p_hold?: string; p_shop?: string }) => {
    await Promise.resolve();
    const h = name === "voice_claim_hold" ? (db.voice_holds ?? []).find((x) => x.id === a.p_hold && x.shop_id === a.p_shop && !x.consumed_at && cmp(x.expires_at) > Date.now()) : undefined;
    if (h) h.consumed_at = new Date().toISOString();
    return { data: h ? [{ ...h }] : [], error: null };
  }, auth: { admin: { getUserById: async () => ({ data: { user: { email: "owner@example.com" } } }) } } };
}
