import type { Metadata } from "next";
import { requireUser } from "@/app/_auth/session";
import { loadBudget } from "@/app/_budget/data";
import { AppShell } from "@/app/_components/AppShell";
import { BudgetEditor } from "./BudgetEditor";

export const metadata: Metadata = {
  title: "예산 · Velt",
};

export default async function BudgetPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  await requireUser();
  const params = await searchParams;
  const month = typeof params.month === "string" ? params.month : undefined;
  const view = await loadBudget(month);

  return (
    <AppShell activePath="/budget">
      <BudgetEditor key={view.month} initialView={view} />
    </AppShell>
  );
}
