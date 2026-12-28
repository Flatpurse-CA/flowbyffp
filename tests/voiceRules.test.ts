import { describe, expect, it } from "vitest";
import { openStarts, parseHours, parseServices } from "@/lib/voice/clientCalendar";
import { fill, optOutUntil } from "@/lib/voice/outbound";
import { afterCall, decideOutcome, isCallTime, leadZone, mayDial, nextCallTime, overage, retryAt, saidTime, spreadTimes } from "@/lib/voice/rules";

const YEG = "America/Edmonton";
const at = (s: string) => new Date(`${s}-07:00`); // Edmonton winter time

describe("calling hours, in the lead's own time", () => {
  // 2027-01-11 is a Monday
  it.each([["2027-01-11T08:59:59", false], ["2027-01-11T09:00:00", true], ["2027-01-11T21:29:59", true], ["2027-01-11T21:30:00", false], ["2027-01-16T09:59:00", false], ["2027-01-16T10:00:00", true], ["2027-01-16T17:59:00", true], ["2027-01-16T18:00:00", false], ["2027-01-17T10:00:00", true]])("%s allowed: %s", (t, ok) => expect(isCallTime(at(t), YEG)).toBe(ok));
  it("waits for the next open window", () => {
    expect(nextCallTime(at("2027-01-11T06:00:00"), YEG)).toEqual(at("2027-01-11T09:00:00"));
    expect(nextCallTime(at("2027-01-15T22:00:00"), YEG)).toEqual(at("2027-01-16T10:00:00")); // Friday night to Saturday
    expect(nextCallTime(at("2027-01-17T18:00:00"), YEG)).toEqual(at("2027-01-18T09:00:00")); // Sunday evening to Monday
  });
  it("uses the lead's zone, not the shop's", () => {
    expect(isCallTime(at("2027-01-11T09:30:00"), "America/Vancouver")).toBe(false); // 8:30 there
    expect(isCallTime(at("2027-01-11T20:00:00"), "America/Toronto")).toBe(false); // 10 pm there
  });
  it("holds on the day clocks change", () => expect(nextCallTime(new Date("2027-03-14T08:00:00Z"), YEG).toISOString()).toBe("2027-03-14T16:00:00.000Z"));
  it("finds the zone from the form, then the area code", () => {
    expect(leadZone("+17805550142", null)).toBe(YEG);
    expect(leadZone("+17805550142", "America/Toronto")).toBe("America/Toronto");
    expect(leadZone("+17805550142", "Nowhere/Land")).toBe(YEG);
    expect(leadZone("+12125550142", null)).toBeNull();
  });
});

describe("before dialling", () => {
  const good = { phone: "+17805550142", timezone: null, consentName: "Emma", businessLive: true, hasLine: true, optedOut: false, minutesLeft: true, now: at("2027-01-11T12:00:00") };
  it("dials only when every rule passes", () => expect(mayDial(good)).toEqual({ ok: true }));
  it.each([[{ optedOut: true }], [{ consentName: null }], [{ businessLive: false }], [{ hasLine: false }], [{ minutesLeft: false }], [{ phone: "+12125550142" }]])("blocks %o", (x) => expect(mayDial({ ...good, ...x })).toHaveProperty("block"));
  it("queues outside hours", () => expect(mayDial({ ...good, now: at("2027-01-11T22:00:00") })).toEqual({ ok: false, waitUntil: at("2027-01-12T09:00:00") }));
});

describe("after a call", () => {
  const now = at("2027-01-11T12:00:00");
  const input = { attempts: 1, now, timezone: YEG };
  it("retries after 2 hours, once the next day, then stops", () => {
    expect(retryAt(1, now)).toEqual(at("2027-01-11T14:00:00"));
    expect(retryAt(2, now)).toEqual(at("2027-01-12T12:00:00"));
    expect(retryAt(3, now)).toBeNull();
    expect(afterCall("no_answer", { ...input, attempts: 3 }).status).toBe("closed");
  });
  it("calls back when they asked, inside calling hours", () => {
    expect(afterCall("call_later", { ...input, callbackAt: at("2027-01-13T15:00:00").toISOString() }).next_call_at).toBe(at("2027-01-13T15:00:00").toISOString());
    expect(afterCall("call_later", { ...input, callbackAt: at("2027-01-13T23:00:00").toISOString() }).next_call_at).toBe(at("2027-01-14T09:00:00").toISOString());
    expect(afterCall("call_later", input).status).toBe("person");
  });
  it("closes a poor fit with the reason", () => expect(afterCall("not_a_fit", { ...input, notFitReason: "Outside the area" })).toMatchObject({ status: "closed", reason: "Outside the area" }));
  const base = { booked: false, optedOut: false, notConnected: false, toolErrors: 0 };
  it("trusts Flow's records over what was said", () => {
    expect(decideOutcome({ ...base, said: "booked" })).toBe("needs_person");
    expect(decideOutcome({ ...base, said: "other", booked: true })).toBe("booked");
    expect(decideOutcome({ ...base, booked: true, optedOut: true })).toBe("opted_out");
    expect(decideOutcome({ ...base, said: "other", toolErrors: 2 })).toBe("needs_person");
    expect(decideOutcome({ ...base, said: "voicemail" })).toBe("no_answer");
  });
  it("reads a spoken time on their clock", () => {
    expect(saidTime("2027-01-13T15:00", YEG)).toBe("2027-01-13T22:00:00.000Z");
    expect(saidTime("2027-01-13T15:00:00-05:00", YEG)).toBe("2027-01-13T20:00:00.000Z");
    expect(saidTime("next Tuesday", YEG)).toBeNull();
  });
});

it("bills only minutes past the plan, at 35 cents", () => {
  expect(overage(150, 150)).toEqual({ minutes: 0, cents: 0 });
  expect(overage(160, 150)).toEqual({ minutes: 10, cents: 350 });
});
it("keeps do-not-call requests 3 years and 14 days", () => expect(optOutUntil(new Date("2027-01-11T00:00:00Z")).toISOString()).toBe("2030-01-25T00:00:00.000Z"));
it("offers two times at least two hours apart when it can", () => {
  const t = (h: number) => at(`2027-01-11T${String(h).padStart(2, "0")}:00:00`).toISOString();
  expect(spreadTimes([t(9), t(10), t(11), t(12)], 2)).toEqual([t(9), t(11)]);
  expect(spreadTimes([t(9), t(10)], 2)).toEqual([t(9), t(10)]);
});
it("fills the words in double braces", () => expect(fill("Hi {{a}}, {{b}}.", { a: "Emma" })).toBe("Hi Emma, ."));

describe("client facts sheet", () => {
  it("reads hours and services", () => {
    expect(parseHours("Mon-Tue 9:00-17:00\nSat 10:00-14:00").hours).toEqual({ 1: ["09:00", "17:00"], 2: ["09:00", "17:00"], 6: ["10:00", "14:00"] });
    expect(parseHours("weekdays").error).toBeTruthy();
    expect(parseServices("Roof check | 60 | Free | 42").services[0]).toEqual({ code: "svc_1", name: "Roof check", minutes: 60, price: "Free", eventTypeId: 42 });
    expect(parseServices("Roof check").error).toBeTruthy();
  });
  it("finds open times around busy ones", () => {
    const starts = openStarts({ 1: ["09:00", "12:00"] }, YEG, 60, "2027-01-11", "2027-01-12", [{ start: +at("2027-01-11T10:00:00"), end: +at("2027-01-11T11:00:00") }], +at("2027-01-10T12:00:00"));
    expect(starts).toEqual([at("2027-01-11T09:00:00").toISOString(), at("2027-01-11T11:00:00").toISOString()]);
  });
});
