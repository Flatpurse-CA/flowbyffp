"use client";

import { useState } from "react";
import { DASH_ROWS, SmartDefaultRow } from "@/components/SmartDefaultRow";
import type { DefaultKey, MessagePreview } from "@/lib/smartDefaults";
import { setDefault } from "../defaultsActions";

export function FeatureSwitch({ id, title, line, initial, preview }: { id: DefaultKey; title: string; line: string; initial: boolean; preview: MessagePreview | null }) {
  const [on, setOn] = useState(initial);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div style={{ ...DASH_ROWS, background: "var(--dsurface1)", border: "1px solid var(--dw07)", borderRadius: 16, padding: "4px 20px" }}>
      <SmartDefaultRow title={title} line={line} on={on} note={note} preview={preview} last onChange={async (next) => {
        setOn(next); setNote(null);
        const r = await setDefault(id, next).catch(() => ({ error: "Couldn't save that. Check your connection." }));
        if (r.error) { setOn(!next); setNote(r.error); }
      }} />
    </div>
  );
}
