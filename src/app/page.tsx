import { requireUser } from "@/app/_auth/session";
import { loadAssetSummary } from "@/app/_asset/data";
import { loadHome } from "@/app/_expense/data";
import { AppShell } from "@/app/_components/AppShell";
import { HomeDashboard } from "./HomeDashboard";

export default async function HomePage() {
  await requireUser();
  const [data, assetSummary] = await Promise.all([loadHome(), loadAssetSummary()]);

  return (
    <AppShell activePath="/">
      <HomeDashboard data={data} assetSummary={assetSummary} />
    </AppShell>
  );
}
