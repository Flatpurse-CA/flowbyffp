import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { consentText } from "@/lib/voice/prompts";
import { RequestCall } from "./RequestCall";
import { callFormBusiness } from "./business";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Request a call", robots: { index: false, follow: false } };

export default async function RequestCallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = await callFormBusiness(createAdminClient(), id);
  if (!b) notFound();
  return <RequestCall id={id} name={b.name} agent={b.client?.agent_name ?? "Flo"} consent={consentText(b.name)} />;
}
