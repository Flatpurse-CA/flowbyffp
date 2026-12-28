"use server";

import { after } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { createAdminClient } from "@/lib/supabase/admin";
import { alertBusiness } from "@/lib/voice/business";
import { e164, firstNameOf, str } from "@/lib/voice/core";
import { addLead, dialLead, isOptedOut, saveConsent } from "@/lib/voice/outbound";
import { consentText } from "@/lib/voice/prompts";
import { leadZone, nextCallTime } from "@/lib/voice/rules";
import { callFormBusiness } from "./business";

const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "");

export async function requestCall(id: string, fd: FormData): Promise<{ done?: string; error?: string }> {
  const name = str(fd.get("name"), 80);
  const phone = e164(str(fd.get("phone"), 30));
  const interest = str(fd.get("interest"), 120);
  if (!name) return { error: "Add your name." };
  if (!phone) return { error: "Check the phone number. Include the area code." };
  if (!interest) return { error: "Tell us what the call is about." };

  const [ipOk, phoneOk] = await Promise.all([checkRateLimit(`call-form:${await getClientIp()}`, 8, 3_600_000), checkRateLimit(`call-form:${phone}`, 3, 86_400_000)]);
  if (!ipOk || !phoneOk) return { error: "That's a lot of requests. Please try again later, or call us." };

  const admin = createAdminClient();
  const b = await callFormBusiness(admin, id);
  if (!b) return { error: "This form is closed right now." };

  const tz = str(fd.get("tz"), 60) || null;
  const agreed = fd.get("consent") === "on";
  const zone = leadZone(phone, tz);
  // What they saw must be what is saved.
  if (agreed && fd.get("consent_text") !== consentText(b.name)) return { error: "This page changed. Reload it and try again." };
  if (agreed) await saveConsent(admin, b, { name, phone, pageUrl: `${site()}/request-call/${id}` });

  // No consent, a past "don't call me", or a number we can't time: a person follows up, never Flo.
  const person = !agreed ? "Didn't agree to AI calls. Call them yourself" : !zone ? "Not a Canadian number. Call them yourself" : (await isOptedOut(admin, b.id, phone)) ? "On your do-not-call list, but asked for a call" : undefined;
  const live = b.client ? b.client.live : b.ready;
  const lead = await addLead(admin, b, { source: live ? "form" : "test", name, phone, interest, timezone: tz, person });

  if (person) {
    after(() => alertBusiness(admin, b, `${name} asked for a call`, [`${name} (${phone}) asked for a call about ${interest}.`, `${person}.`]));
    return { done: `Thanks, ${firstNameOf(name)}. Someone from ${b.name} will be in touch.` };
  }
  after(() => dialLead(admin, lead).then(() => undefined).catch((e) => console.error("[voice] first dial failed", e)));
  const now = new Date();
  const next = nextCallTime(now, zone!);
  const when = next.getTime() === now.getTime() ? "shortly" : new Intl.DateTimeFormat("en-CA", { timeZone: zone!, weekday: "long", hour: "numeric", minute: "2-digit" }).format(next).replace(/^(\w+),? /, "$1 after ");
  return { done: `Thanks, ${firstNameOf(name)}. We'll call you ${when}.` };
}
