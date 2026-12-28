import { requireUser } from "@/app/_auth/session";
import { loadHome } from "@/app/_expense/data";
import { AppShell } from "@/app/_components/AppShell";
import { HomeDashboard } from "./HomeDashboard";

export default async function HomePage() {
  await requireUser();
  const data = await loadHome();

  return (
    <AppShell activePath="/">
      <HomeDashboard data={data} />
    </AppShell>
  );
}
