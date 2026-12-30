import type { Metadata } from "next";
import { requireUser } from "@/app/_auth/session";
import { loadAssets } from "@/app/_asset/data";
import { AppShell } from "@/app/_components/AppShell";
import { AssetsClient } from "./AssetsClient";

export const metadata: Metadata = {
  title: "자산 · Velt",
};

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ unit?: string | string[] }>;
}) {
  await requireUser();
  const params = await searchParams;
  const unit = typeof params.unit === "string" ? params.unit : undefined;
  const data = await loadAssets(unit);

  return (
    <AppShell activePath="/assets">
      <AssetsClient data={data} />
    </AppShell>
  );
}
