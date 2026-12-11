import { createAdminClient } from "@/lib/supabase/admin";
import { assignVoiceNumber, removeVoiceNumber } from "./actions";

export const dynamic = "force-dynamic";

const input: React.CSSProperties = { background: "var(--asurface2, var(--asurface1))", border: "1px solid var(--aw07)", borderRadius: 10, padding: "9px 12px", color: "var(--atext2)", fontSize: 14, fontFamily: "inherit" };
const btn: React.CSSProperties = { background: "rgb(109,40,217)", color: "#fff", border: "none", borderRadius: 10, padding: "9px 16px", fontSize: 14, fontWeight: 700, cursor: "pointer" };

/** Flow Voice: which Twilio number belongs to which salon. */
export default async function AdminVoicePage() {
  const admin = createAdminClient();
  const [{ data: numbers }, { data: shops }] = await Promise.all([
    admin.from("voice_numbers").select("phone_e164, shop_id, created_at, shops(name)").order("created_at", { ascending: false }),
    admin.from("shops").select("id, name, voice_enabled").order("name").limit(1000),
  ]);
  const rows = (numbers ?? []) as unknown as { phone_e164: string; shop_id: string; shops: { name: string } | null }[];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h1 style={{ color: "var(--atext2)", fontSize: 22, fontWeight: 800, margin: "0 0 4px", letterSpacing: "-0.03em" }}>Flow Voice numbers</h1>
        <p style={{ color: "var(--aw3)", fontSize: 13, margin: 0 }}>Assign each Pro+ salon its Twilio number. When that number is called, Flo answers as that salon.</p>
      </div>

      <form action={assignVoiceNumber} style={{ display: "flex", gap: 10, flexWrap: "wrap", background: "var(--asurface1)", border: "1px solid var(--aw07)", borderRadius: 16, padding: "16px 20px" }}>
        <input name="phone" placeholder="+1 780 555 0123" required style={{ ...input, minWidth: 180 }} />
        <select name="shop_id" required style={{ ...input, minWidth: 240, flex: 1 }} defaultValue="">
          <option value="" disabled>Choose a salon</option>
          {(shops ?? []).map((s) => <option key={s.id as string} value={s.id as string}>{s.name as string}{s.voice_enabled ? " · Voice on" : ""}</option>)}
        </select>
        <button type="submit" style={btn}>Assign</button>
      </form>

      <div style={{ background: "var(--asurface1)", border: "1px solid var(--aw07)", borderRadius: 16, padding: "8px 20px" }}>
        {rows.length === 0 ? (
          <p style={{ color: "var(--aw3)", fontSize: 13, padding: "12px 0", margin: 0 }}>No numbers assigned yet.</p>
        ) : rows.map((r) => (
          <div key={r.phone_e164} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", borderBottom: "1px solid var(--aw07)" }}>
            <span style={{ color: "var(--atext2)", fontWeight: 700, fontSize: 14, minWidth: 150 }}>{r.phone_e164}</span>
            <span style={{ color: "var(--atext2)", fontSize: 14, flex: 1 }}>{r.shops?.name ?? r.shop_id}</span>
            <form action={removeVoiceNumber}>
              <input type="hidden" name="phone" value={r.phone_e164} />
              <button type="submit" style={{ ...btn, background: "transparent", color: "var(--atext2)", border: "1px solid var(--aw07)" }}>Remove</button>
            </form>
          </div>
        ))}
      </div>
    </div>
  );
}
