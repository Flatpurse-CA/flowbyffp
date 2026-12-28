/** No clear answer (timeout or server error) has `status: null`: the call may or may not have gone out. */
export class ElevenError extends Error {
  constructor(readonly status: number | null, message: string) { super(message); }
}

export async function eleven<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new ElevenError(401, "ELEVENLABS_API_KEY is not set");
  let r: Response;
  try {
    r = await fetch(`https://api.elevenlabs.io${path}`, {
      method, headers: { "xi-api-key": key, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000), cache: "no-store",
    });
  } catch (e) {
    throw new ElevenError(null, `ElevenLabs didn't answer: ${e instanceof Error ? e.message : e}`);
  }
  const text = await r.text();
  if (!r.ok) throw new ElevenError(r.status >= 500 ? null : r.status, `ElevenLabs ${r.status}: ${text.slice(0, 300)}`);
  try { return (text ? JSON.parse(text) : {}) as T; } catch { throw new ElevenError(null, "ElevenLabs sent an unreadable answer"); }
}
