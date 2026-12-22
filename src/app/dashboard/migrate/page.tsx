import { redirect } from "next/navigation";
import { getShopContext } from "@/lib/dashboard/shop";
import { listImports } from "./actions";
import { MigrateClient } from "./MigrateClient";
import { PLATFORMS, type PlatformId } from "@/lib/migrate/platforms";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function MigratePage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  const ctx = await getShopContext();
  if (ctx && ctx.role !== "owner") redirect("/dashboard");

  const imports = ctx ? await listImports() : [];

  return <MigrateClient imports={imports} initialPlatform={PLATFORMS.some((p) => p.id === from) ? (from as PlatformId) : null} />;
}
